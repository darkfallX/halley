import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openStore, type Store } from '@orbit/db'
import type { JourneyReport } from '@orbit/sdk'
import type { Chain } from '@orbit/stellar'
import { JOURNEYS, finishCrossings, sealJourney, stepsOf, verifyJourney } from '../src/index.ts'
import { canCross, forwardTo } from '../src/crossing.ts'
import { Passkey, compact } from '../src/passkey.ts'
import { Trip } from '../src/trip.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
afterAll(() => store.close())
beforeEach(() => store.db.exec('truncate experiments, stamps, runs, steps, attempts, events, outbox, leases, crossings'))
afterEach(() => vi.unstubAllGlobals())
const me = Keypair.random().publicKey()
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

it('says what each trip does, step by step, with no step named twice', () => {
  expect(JOURNEYS.map(j => j.id)).toEqual(['R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09'])
  for (const j of JOURNEYS) expect(new Set(j.steps.map(s => s.name)).size, j.id).toBe(j.steps.length)
})

it('keeps the digit that cannot cross, and names who the money is for', () => {
  expect(canCross(12_345_678n)).toEqual({ crosses: 12_345_670n, stays: 8n })
  expect(canCross(9n)).toEqual({ crosses: 0n, stays: 9n })
  const data = Buffer.from(forwardTo(me).slice(2), 'hex')
  expect([data.readUInt32BE(28), data.subarray(32).toString()]).toEqual([56, me])
  expect(() => forwardTo(StrKey.encodeContract(Buffer.alloc(32)))).toThrow()
})

const run = async () => {
  await store.createRun('r', { network: 'testnet', actor: 'x', idempotencyKey: 'k', route: 'R99', params: {}, steps: ['one', 'two'] })
  await store.claimRun(['R99'])
  for (const state of ['PLANNED', 'READY', 'RUNNING'] as const) await store.moveRun('r', state)
  const chain = {
    balance: async () => 0n,
    settle: async () => {
      throw new Error('connection lost')
    },
  } as unknown as Chain
  return new Trip({
    chain,
    store,
    manifest: null!,
    id: 'r',
    info: {
      id: 'R99',
      name: 'Test',
      apps: [],
      about: '',
      steps: [
        { name: 'one', app: 'a', what: 'first' },
        { name: 'two', app: 'a', what: 'second' },
      ],
    },
  })
}

it('stops at the first thing that is not true', async () => {
  const trip = await run()
  await expect(trip.step('two', async () => {})).rejects.toThrow('the next step is "one"')
  const problem = await trip.step('one', async step => step.check('two and two', 4, 5, 'read')).catch(e => e)
  const report = await trip.finish(problem)
  expect(report.state).toBe('FAILED')
  expect(report.steps.map(s => s.result)).toEqual(['failed', 'not reached'])
  expect((await store.run('r'))!.steps.map(s => s.state)).toEqual(
    ['CANCELLED', 'CANCELLED'].map((s, i) => (i ? s : expect.stringMatching(/CANCELLED|REJECTED_PREFLIGHT/))),
  )
})

it('never writes off a payment it lost sight of', async () => {
  const trip = await run()
  await store.lease('ACCOUNT', 'r', 60)
  const problem = await trip
    .step('one', step => step.handOver({ to: 'someone', protectedBy: 'x', order: {}, watch: [], work: async () => ({ hash: 'h' }) }))
    .catch(e => e)
  expect((await trip.finish(problem)).state).toBe('RECOVERY_REQUIRED')
  expect(await store.lease('ACCOUNT', 'someone else', 60)).toBeNull() // and its account stays taken
})

it('cannot write a secret down, not in a fact, a check, an event or an error', async () => {
  const trip = await run()
  trip.keepSecret('4.1234567', 'abcdef99')
  const problem = await trip
    .step('one', async step => {
      await step.see({ arrived: '4.1234567' })
      step.check('key', 'x', 'x abcdef99', 'read')
    })
    .catch(e => e)
  const report = await trip.finish(problem)
  const everything = JSON.stringify([report, await store.events('r'), await store.run('r')])
  expect(everything).not.toMatch(/4\.1234567|abcdef99/)
  expect(everything).toContain('[secret]')
  expect(trip.leaks).toBeGreaterThan(0)
})

it('does not call a trip finished when a secret was nearly written down', async () => {
  const trip = await run()
  trip.keepSecret('4.1234567')
  await trip.step('one', step => step.see({ arrived: '4.1234567' }))
  await trip.step('two', async () => {})
  expect(await trip.finish(null)).toMatchObject({ state: 'FAILED', problem: expect.stringContaining('It was blocked') })
})

it('gives its accounts back when it is done, so the next trip need not wait', async () => {
  const trip = await run()
  await store.lease('ACCOUNT', 'r', 60)
  await trip.finish(new Error('x'))
  expect(await store.lease('ACCOUNT', 'someone else', 60)).not.toBeNull()
})

it('has a passkey that signs for its own site only', async () => {
  const key = new Passkey('https://halley.example')
  const options = (rpId: string) => ({ optionsJSON: { challenge: Buffer.alloc(32, 7).toString('base64url'), rpId } })
  await expect(key.startAuthentication(options('halley-rewards.example'))).rejects.toThrow('belongs to halley.example')
  const spki = createPublicKey({
    key: Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), key.publicKey]),
    format: 'der',
    type: 'spki',
  })
  for (let i = 0; i < 20; i++) {
    const { response } = await key.startAuthentication(options('halley.example'))
    const signature = compact(Buffer.from(response.signature, 'base64url'))
    const client = Buffer.from(response.clientDataJSON, 'base64url')
    const signed = Buffer.concat([Buffer.from(response.authenticatorData, 'base64url'), createHash('sha256').update(client).digest()])
    expect(verify('sha256', signed, { key: spki, dsaEncoding: 'ieee-p1363' }, signature)).toBe(true)
    // The network turns the larger of the two valid signatures away.
    expect(
      BigInt(`0x${signature.subarray(32).toString('hex')}`) <= 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n / 2n,
    ).toBe(true)
  }
})

const crossing = { runId: 'r', seq: 0, direction: 'to-stellar', sourceTx: '0xleft', amount: '10', recipient: me }
/** One crossing that left Arc, approved by Circle, on a chain that says whether it has already arrived. */
async function halfway(o: { left: boolean; arrived: boolean }) {
  await store.createRun('r', { network: 'testnet', actor: 'x', idempotencyKey: 'k', route: 'R05', params: {}, steps: ['one'] })
  await store.saveCrossing(crossing)
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url instanceof Request ? url.url : url).includes('circle.com'))
      return answer({ messages: [{ message: `0x${'ab'.repeat(60)}`, attestation: '0xcd', status: 'complete', eventNonce: '1' }] })
    const { id, method } = JSON.parse(String(init?.body ?? (url as Request).body)) as { id: number; method: string }
    if (method !== 'eth_getTransactionReceipt') throw new Error(`asked Arc for ${method}`)
    return answer({
      jsonrpc: '2.0',
      id,
      result: {
        status: o.left ? '0x1' : '0x0',
        blockNumber: '0x1',
        logs: [],
        transactionHash: '0xleft',
        type: '0x2',
        transactionIndex: '0x0',
        gasUsed: '0x1',
        cumulativeGasUsed: '0x1',
        effectiveGasPrice: '0x1',
      },
    })
  })
  const sent: unknown[] = []
  const chain = {
    read: async () => o.arrived,
    send: async (_: unknown, op: unknown) => (sent.push(op), { hash: 'delivered' }),
  } as unknown as Chain
  const done = await finishCrossings(store, chain, Keypair.random(), 0.1)
  return { sent: sent.length, done, state: (await store.crossings('all'))[0]?.state ?? 'dropped' }
}
it('finishes a crossing by delivering it once, never by sending it again', async () => {
  expect(await halfway({ left: true, arrived: false })).toMatchObject({ sent: 1, state: 'arrived', done: [{ arrived: 'delivered' }] })
})
it('leaves a crossing alone that someone else has delivered', async () => {
  expect(await halfway({ left: true, arrived: true })).toMatchObject({ sent: 0, state: 'arrived' })
})
it('forgets a crossing that never left', async () => {
  expect(await halfway({ left: false, arrived: false })).toMatchObject({ sent: 0, state: 'dropped' })
})

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const evidenceKey = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const report = (moves: { who: string; coin: string; atoms: string }[]) =>
  ({
    runId: 'r',
    route: 'R99',
    name: 'Test',
    state: 'COMPLETED',
    startedAt: '',
    endedAt: '',
    missing: [],
    limits: [],
    problem: null,
    steps: [
      {
        name: 'one',
        app: 'a',
        what: 'x',
        result: 'done',
        protectedBy: null,
        facts: {},
        checks: [],
        why: null,
        tx: { network: 'testnet', hash: 'abc', ledger: 5, ok: true, sentBy: 'us', fee: '1', moves },
      },
    ],
  }) satisfies JourneyReport
const wrong = async (r: JourneyReport, stellar: { successful: boolean; ledger: number } | null) => {
  vi.stubGlobal('fetch', async (url: string) =>
    !stellar
      ? answer({}, 404)
      : url.includes('/effects')
        ? answer({
            _links: { next: { href: '' } },
            _embedded: {
              records: [
                { type: 'account_credited', account: me, asset_type: 'native', amount: '2.0000000' },
                { type: 'account_debited', account: me, asset_code: 'USDC', asset_issuer: 'G', amount: '1.0000000' },
              ],
            },
          })
        : answer(stellar),
  )
  return (await verifyJourney(sealJourney(r, [], privateKey), { evidenceKey })).filter(x => x.verdict !== 'verified').map(x => x.verdict)
}
it('checks a trip against public records, and catches every kind of lie', async () => {
  const [xlm, usdc] = [
    { who: me, coin: 'XLM', atoms: '20000000' },
    { who: me, coin: 'USDC:G', atoms: '-10000000' },
  ]
  const real = { successful: true, ledger: 5 }
  expect(await wrong(report([xlm, usdc]), real)).toEqual([])
  expect(await wrong(report([{ ...xlm, atoms: '20000001' }, usdc]), real)).toEqual(['mismatch: Stellar says 20000000'])
  expect(await wrong(report([xlm]), real)).toEqual(['mismatch: Stellar also shows -10000000 USDC:G'])
  expect(await wrong(report([xlm, usdc]), { ...real, ledger: 6 })).toHaveLength(1)
  expect(await wrong(report([xlm, usdc]), { ...real, successful: false })).toHaveLength(1)
  expect(await wrong(report([xlm, usdc]), null)).toEqual(['missing'])
  const files = sealJourney(report([xlm, usdc]), [], privateKey)
  const edited = { ...files, 'journey.json': files['journey.json']!.replace('20000000', '30000000') }
  expect((await verifyJourney(edited, { evidenceKey })).filter(r => r.verdict === 'mismatch').map(r => r.what)).toEqual(['journey.json'])
})

it('hands on at most one dollar, and admits it when the dollar never came back', async () => {
  const trip = await run()
  expect(() => trip.handOn(1n)).toThrow('no dollar arrived')
  trip.arrived(me, 10_000_000n)
  for (const name of ['one', 'two']) await trip.step(name, async () => {})
  trip.handOn(181_024_181n) // test prices turned one dollar into eighteen
  expect((await trip.finish(null)).dollar).toEqual({ account: me, arrived: '10000000', left: '10000000', setAside: '171024181' })
})
it('leaves the dollar unaccounted for when a trip stops half way', async () => {
  const trip = await run()
  trip.arrived(me, 9_000_000n)
  expect((await trip.finish(new Error('x'))).dollar).toEqual({ account: me, arrived: '9000000', left: null, setAside: '0' })
})
it('gives a borrowed dollar back, and only then', () => {
  const bridge = JOURNEYS.find(j => j.id === 'R05')!
  expect([stepsOf(bridge, false).at(-1)!.name, stepsOf(bridge, true).at(-1)!.name]).toEqual(['twice', 'give-back'])
})
