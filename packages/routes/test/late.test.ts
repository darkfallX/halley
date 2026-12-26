import { readFile } from 'node:fs/promises'
import { Keypair, scValToNative, type xdr } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { type Store, openStore } from '@orbit/db'
import { type Chain, NoAnswer, Refused } from '@orbit/stellar'
import { R01_STEPS, beginRecovery, lapAccount, runLap } from '../src/lap.ts'
import { bringHome } from '../src/late.ts'
import type { Manifest } from '../src/manifest.ts'
import type { FeedKeeper } from '../src/upkeep.ts'

let store: Store
let manifest: Manifest
beforeAll(async () => {
  store = await openStore()
  manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
}, 60_000)
afterAll(() => store.close())

const ONE = 10_000_000n
const [OUT_PAYS, HOME_PAYS] = [9_930_000n, 9_900_000n]
const master = Keypair.random()
const feeds = { fresh: async () => {} } as unknown as FeedKeeper
type Order = { route: string; amount_in: bigint; nonce: bigint }
/** What happens to one payment: it lands, it never does, or it lands and we never hear of it. After "cut", our server is gone. */
type Fate = 'lands' | 'cut before it lands' | 'cut after it lands'

/** Stellar, which goes on when our server stops: two coins, the guard's receipts, and every payment it ever ran. */
function stellar(...fates: Fate[]) {
  const held = { ODUSD: 1_000n * ONE, ODEUR: 0n }
  const receipts: object[] = []
  const ran = new Map<string, object>()
  const world = { held, receipts, sent: [] as string[], no: null as Refused | null, silent: false }
  const orderIn = ({ body }: xdr.Operation) => {
    const called = body.type === 'invokeHostFunction' ? body.invokeHostFunctionOp.hostFunction : null
    if (called?.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a trade')
    return scValToNative(called.invokeContract.args[0]!) as Order
  }
  const chain = {
    ledger: async () => 100 + ran.size,
    balance: async (token: string) => held[token === manifest.assets.ODUSD ? 'ODUSD' : 'ODEUR'],
    read: async (contract: string, method: string) => {
      if (method === 'active_policy') return [1, null]
      if (method === 'next_nonce') return BigInt(receipts.length)
      if (method === 'receipt') return receipts.at(-1) ?? null
      if (method === 'preview') return { floor_out: 1n }
      return contract === manifest.pools.A ? OUT_PAYS : HOME_PAYS
    },
    readTogether: async () => Promise.reject(new NoAnswer('nobody answers')),
    simulate: async (_: string, operation: xdr.Operation) => {
      if (world.no) throw world.no
      return orderIn(operation)
    },
    sign: (order: Order) => ({ hash: `${order.route} ${order.nonce} ${world.sent.length} ${Math.random()}`, validUntil: 1, bytes: order }),
    submit: async ({ hash, bytes: order }: { hash: string; bytes: Order }) => {
      world.sent.push(order.route)
      const fate = fates.shift() ?? 'lands'
      if (fate !== 'cut before it lands') {
        if (order.nonce !== BigInt(receipts.length)) throw new Error('the guard takes each number once')
        const [debit, credit] = [order.amount_in, order.route === 'OUT' ? OUT_PAYS : HOME_PAYS]
        held.ODUSD += order.route === 'OUT' ? -debit : credit
        held.ODEUR += order.route === 'OUT' ? credit : -debit
        receipts.push({ route: order.route, debit, credit, floor_out: 1n })
        ran.set(hash, { status: 'success', hash, ledger: 101 + ran.size, feePaid: 100n, value: receipts.at(-1) })
      }
      return fate === 'lands' ? ran.get(hash) : new Promise(() => {}) // our server never gets to read the answer
    },
    settle: async (hash: string) => {
      if (world.silent) throw new NoAnswer('nobody answers')
      return ran.get(hash) ?? { status: 'expired', hash }
    },
  }
  return Object.assign(world, { chain: chain as unknown as Chain })
}

/** One lap, with a key that can be made again. */
async function fly(id: string, chain: Chain) {
  await store.createRun(id, {
    network: 'testnet',
    actor: 'someone',
    idempotencyKey: id,
    route: 'R01',
    params: { atoms: `${ONE}` },
    steps: R01_STEPS,
  })
  await store.claimRun(['R01'])
  const report = await runLap({ chain, store, manifest, feeds, account: lapAccount(master, id), id, atoms: ONE, label: id })
  await store.saveResult(id, report, {})
  return report
}
/** Flies a lap until our server is cut off in the middle of it. Whatever it still held in memory is gone. */
async function cutOff(id: string, ...fates: Fate[]) {
  const [world, before] = [stellar(...fates), id === 'twice' ? 1 : fates.length]
  void fly(id, world.chain)
  while (world.sent.length < before) await new Promise(done => setTimeout(done, 5))
  return world
}
const home = (id: string, chain: Chain, key = master) => bringHome({ chain, store, manifest, feeds, master: key, id })
async function startAgain(id: string, chain: Chain) {
  await (await beginRecovery(store, chain)).finished
  return home(id, chain)
}

it('brings a dollar home that was away when our server stopped, and says that it came late', async () => {
  const { chain, held, sent } = await cutOff('away', 'cut after it lands')
  const { report } = await startAgain('away', chain)
  expect(report).toMatchObject({
    state: 'PARTIAL',
    owner: lapAccount(master, 'away').publicKey(),
    startedLedger: 100,
    legs: [
      { name: 'out', paid: '10000000', received: '9930000', networkFee: '100' },
      { name: 'home', paid: '9930000', received: '9900000' },
    ],
    stoppedAt: { step: 'home', fault: 'ours', reason: expect.stringMatching(/^our worker stopped during this lap\. The dollar came home/) },
    accounting: { returned: '9900000', principalDelta: '-100000', leftOver: '0', networkFees: '200' },
    homeAfter: { seconds: 5 },
  })
  expect([sent, held.ODEUR, await store.runState('away')]).toEqual([['OUT', 'HOME'], 0n, 'PARTIAL'])
  expect(await store.strandedLaps()).toEqual([])
})

it('never sends a second trade home when the first one landed after all', async () => {
  const { chain, sent } = await cutOff('landed', 'lands', 'cut after it lands')
  const { report } = await startAgain('landed', chain)
  expect(report).toMatchObject({ state: 'PARTIAL', legs: [{ name: 'out' }, { name: 'home' }], accounting: { returned: '9900000' } })
  expect(sent).toEqual(['OUT', 'HOME'])
})

it('sends exactly one more when the first trade home can never land', async () => {
  const { chain, sent, held } = await cutOff('lost on the way', 'lands', 'cut before it lands')
  expect((await startAgain('lost on the way', chain)).home).toBe(true)
  expect([sent, held.ODEUR]).toEqual([['OUT', 'HOME', 'HOME'], 0n])
})

it('sends nothing while the first trade may still land', async () => {
  const world = await cutOff('unknown', 'lands', 'cut after it lands')
  world.silent = true
  const { finished } = await beginRecovery(store, world.chain, () => false)
  await expect(finished).rejects.toThrow('still no answer')
  expect(await home('unknown', world.chain)).toMatchObject({ home: false, why: expect.stringContaining('do not know') })
  expect(world.sent).toEqual(['OUT', 'HOME'])
  // Our server goes on, and asks again the next time.
  world.silent = false
  expect((await home('unknown', world.chain)).home).toBe(true)
  expect(world.sent).toEqual(['OUT', 'HOME'])
})

it('sends no second trade when our server stops again during the late trip home', async () => {
  const world = await cutOff('twice', 'cut after it lands', 'cut after it lands')
  const { chain, sent } = world
  await (await beginRecovery(store, chain)).finished
  void home('twice', chain)
  while (sent.length < 2) await new Promise(done => setTimeout(done, 5))
  // Nobody knows about that one yet, so nobody may send another.
  world.silent = true
  expect((await home('twice', chain)).why).toContain('do not know')
  world.silent = false
  expect((await startAgain('twice', chain)).report).toMatchObject({
    legs: [{ name: 'out' }, { name: 'home' }],
    stoppedAt: { step: 'home' },
  })
  expect(sent).toEqual(['OUT', 'HOME'])
})

it('fetches a dollar that left while we could not look at the balance, although our server never stopped', async () => {
  const { chain, held } = stellar()
  const { balance } = chain
  let looks = 0
  // Only the look after the trade out gets no answer.
  chain.balance = async (...which) => ([3, 4].includes(++looks) ? Promise.reject(new NoAnswer('nobody answers')) : balance(...which))
  // The trade is in the receipt, because it did land.
  expect(await fly('unseen', chain)).toMatchObject({
    state: 'PARTIAL',
    legs: [{ name: 'out', paid: '10000000', received: '9930000' }],
    stoppedAt: { step: 'out', fault: 'ours' },
    accounting: { returned: '0', leftOver: '9930000', networkFees: '100' },
  })
  expect(await store.strandedLaps()).toEqual(['unseen'])
  expect((await home('unseen', chain)).home).toBe(true)
  expect([held.ODEUR, await store.strandedLaps()]).toEqual([0n, []])
})

/** A lap in which one payment is sent, and then nobody hears from Stellar for longer than we ask. Our server goes on. */
async function unheard(id: string, nth: number, lands: boolean) {
  const world = stellar(...Array(nth - 1).fill('lands'), lands ? 'lands' : 'cut before it lands')
  const { submit } = world.chain
  world.chain.submit = async (...signed) => {
    if (world.sent.length < nth - 1) return submit(...signed)
    world.silent = true
    void submit(...signed)
    throw new NoAnswer('nobody answers')
  }
  const waits = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((next: () => void) => setImmediate(next)) as never)
  const report = await fly(id, world.chain)
  waits.mockRestore()
  Object.assign(world.chain, { submit })
  return { ...world, world, report }
}

it('fetches a dollar when nobody knew that it had left, without a new start', async () => {
  const { world, report, chain, sent, held } = await unheard('left unheard', 1, true)
  expect(report).toMatchObject({ state: 'FAILED', legs: [], accounting: { returned: '0', leftOver: '9930000' } })
  expect(await store.strandedLaps()).toEqual(['left unheard'])
  expect((await home('left unheard', chain)).why).toContain('do not know')
  world.silent = false
  expect((await home('left unheard', chain)).home).toBe(true)
  expect([sent, held.ODEUR, await store.strandedLaps()]).toEqual([['OUT', 'HOME'], 0n, []])
})

it('asks again about a payment nobody heard of, and sends one more only when that one can never land', async () => {
  for (const [id, lands, sends] of [
    ['home unheard', true, ['OUT', 'HOME']],
    ['never got home', false, ['OUT', 'HOME', 'HOME']],
  ] as const) {
    const { world, chain, sent, held } = await unheard(id, 2, lands)
    expect(await store.strandedLaps()).toEqual([id])
    world.silent = false
    expect((await home(id, chain)).home).toBe(true)
    expect([sent, held.ODEUR, await store.strandedLaps()]).toEqual([sends, 0n, []])
  }
})

it('says that nothing was lost when the dollar had not left yet', async () => {
  const { chain, sent } = await cutOff('at home', 'cut before it lands')
  const { report } = await startAgain('at home', chain)
  expect(report).toMatchObject({
    state: 'FAILED',
    legs: [],
    stoppedAt: { step: 'out', fault: 'ours' },
    accounting: { returned: '10000000' },
  })
  expect([sent, report!.homeAfter]).toEqual([['OUT'], undefined])
})

it('says why a dollar cannot come home, once, and tries again later', async () => {
  const world = await cutOff('refused', 'cut after it lands')
  world.no = new Refused('x', 14, manifest.guard)
  expect(await startAgain('refused', world.chain)).toEqual({ id: 'refused', home: false, why: 'it would lose too much' })
  await home('refused', world.chain)
  expect((await store.events('refused')).filter(e => e.kind === 'lap.away').map(e => e.body)).toEqual([
    { reason: 'it would lose too much' },
  ])
  expect([await store.strandedLaps(), world.sent]).toEqual([['refused'], ['OUT']])
  world.no = null
  expect((await home('refused', world.chain)).home).toBe(true)
  expect(await store.strandedLaps()).toEqual([])
})

it('brings home what a refused lap left behind, and leaves its signed receipt alone', async () => {
  const world = await cutOff('stopped', 'lands', 'cut before it lands')
  // The same lap, but its way home had been refused, so it ended with a receipt of its own.
  await (await beginRecovery(store, world.chain)).finished
  for (const to of ['RECONCILING', 'PARTIAL'] as const) await store.moveRun('stopped', to)
  await store.saveResult('stopped', { accounting: { leftOver: '9930000' } }, {})
  expect(await store.strandedLaps()).toEqual(['stopped'])
  const { report, why } = await home('stopped', world.chain)
  expect([report, why]).toEqual([undefined, expect.stringContaining('came home all the same')])
  expect((await store.run('stopped'))!.report).toEqual({ accounting: { leftOver: '9930000' } })
  expect((await store.events('stopped')).at(-1)).toMatchObject({ kind: 'lap.home', body: { received: '9900000' } })
  expect(await store.strandedLaps()).toEqual([])
})

it('touches nothing while laps are on hold, with another key, or when Stellar knows more than we do', async () => {
  const world = await cutOff('careful', 'cut after it lands')
  await (await beginRecovery(store, world.chain)).finished
  await store.hold('R01', 'careful', 'money did not add up')
  expect((await home('careful', world.chain)).why).toContain('on hold')
  await store.resume('R01')
  expect((await home('careful', world.chain, Keypair.random())).why).toContain('not made from the key')
  world.receipts.push({ route: 'HOME' })
  expect((await home('careful', world.chain)).why).toContain('no record of')
  world.receipts.pop()
  world.held.ODEUR -= 1n
  expect((await home('careful', world.chain)).why).toContain('does not hold')
  expect(world.sent).toEqual(['OUT'])
})

it('holds every lap when a unit is missing after a late trip home', async () => {
  const world = await cutOff('short', 'cut after it lands')
  const { submit } = world.chain
  world.chain.submit = async signed => {
    const settled = await submit(signed)
    world.held.ODUSD -= 1n
    return settled
  }
  expect((await startAgain('short', world.chain)).home).toBe(false)
  expect(await store.held('R01')).toMatchObject({ run: 'short' })
  await store.resume('R01')
})
