import { generateKeyPairSync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Keypair, scValToNative, type xdr } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { type Store, openStore } from '@orbit/db'
import { type FeedKeeper, type Manifest, R01_STEPS, abandon, lapAccount, runLap } from '@orbit/routes'
import { type Chain, NoAnswer } from '@orbit/stellar'
import { type Fate, ONE, pretendStellar } from '../../../packages/routes/test/pretend.ts'
import { Engine, ourFault } from '../src/engine.ts'

afterEach(() => void vi.restoreAllMocks())

it('says that a silent server broke a run off, and tells strangers nothing else about our insides', () => {
  const silence = "Stellar's test server gave no usable answer for 180 seconds"
  expect(ourFault(new NoAnswer(silence))).toBe(silence)
  expect(ourFault(new Error('ENOENT: C:\\halley\\.data\\testnet-keys.json'))).toBe('our worker hit a problem')
  expect(ourFault('anything')).toBe('our worker hit a problem')
})

/** One pretend Stellar for each account, behind one connection, as the server sees it. */
function network(manifest: Manifest) {
  type World = ReturnType<typeof pretendStellar>
  const worlds = new Map<string, World>()
  const add = (owner: string, ...fates: Fate[]) => worlds.set(owner, pretendStellar(manifest, ...fates)).get(owner)!
  const of = (owner: string) => worlds.get(owner) ?? add(owner)
  const chain = {
    broken: false,
    fund: async () => {},
    sendClassic: async () => {},
    send: async () => {},
    payRent: async () => 0,
    ledger: async () => (chain.broken ? Promise.reject(new NoAnswer('nobody answers')) : 100),
    balance: (token: string, owner: string) => of(owner).chain.balance(token, owner),
    read: (contract: string, method: string, ...args: xdr.ScVal[]) =>
      of(['next_nonce', 'receipt'].includes(method) ? scValToNative(args[0]!) : 'anyone').chain.read(contract, method, ...args),
    simulate: (owner: string, operation: xdr.Operation) => of(owner).chain.simulate(owner, operation),
    sign: (order: never) => of('anyone').chain.sign(order),
    submit: (signed: { bytes: unknown }) => of((signed.bytes as { owner: string }).owner).chain.submit(signed as never),
    settle: async (hash: string) => {
      const all = await Promise.all([...worlds.values()].map(w => w.chain.settle(hash, 0)))
      return all.find(o => o.status === 'success') ?? { status: 'expired', hash }
    },
  }
  return Object.assign(chain, { add, asked: chain as unknown as Chain })
}

const request = (id: string) => ({
  network: 'testnet',
  actor: 'someone',
  idempotencyKey: id,
  route: 'R01',
  params: { atoms: `${ONE}` },
  steps: R01_STEPS,
})

it('flies with accounts it can make again, counts every lap that ended, and fetches what was left away', async () => {
  const store: Store = await openStore()
  const manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8')) as Manifest
  const names = ['admin', 'sponsor', 'traveller', 'feeder1', 'feeder2', 'reporter1', 'reporter2', 'reporter3']
  const keys = { ...Object.fromEntries(names.map(n => [n, Keypair.random()])), evidence: generateKeyPairSync('ed25519').privateKey }
  const { admin } = keys as unknown as { admin: Keypair }
  const chain = network(manifest)
  for (const log of ['log', 'error'] as const) vi.spyOn(console, log).mockReturnValue()
  // Nothing happens by itself in this test. The clock's work is called by hand.
  const clock = vi.spyOn(globalThis, 'setInterval').mockReturnValue(0 as never)

  /** A lap of an earlier server, which stopped right after the trade out had landed. */
  const strand = async (id: string) => {
    const account = lapAccount(admin, id)
    const world = chain.add(account.publicKey(), 'cut after it lands')
    await store.createRun(id, request(id))
    await store.claimRun(['R01'])
    const feeds = { fresh: async () => {} } as unknown as FeedKeeper
    void runLap({ chain: chain.asked, store, manifest, feeds, account, id, atoms: ONE, label: id })
    await vi.waitFor(() => expect(world.sent).toEqual(['OUT']), 10_000)
    return world
  }
  const isHome = (id: string) =>
    vi.waitFor(async () => expect((await store.run(id))!.report).toMatchObject({ homeAfter: { seconds: expect.any(Number) } }), 20_000)
  const before = await strand('before the start')

  const kit = { reports: { catchUp: async () => [] }, looks: { open: async () => {}, closeIdle: async () => 0 } }
  const engine = new Engine({
    store,
    chain: chain.asked,
    manifest,
    keys,
    kit,
    everyMinutes: null,
    orbitMinutes: null,
    readyTarget: 1,
  } as unknown as ConstructorParameters<typeof Engine>[0])
  await engine.start()
  await isHome('before the start')
  expect([before.sent, before.held.ODEUR]).toEqual([['OUT', 'HOME'], 0n])
  expect(engine.lapsOver).toBe(0)

  await store.createRun('good', request('good'))
  engine.wake()
  await vi.waitFor(() => expect(engine.lapsOver).toBe(1), 20_000)
  expect((await store.run('good'))!.state).toBe('COMPLETED')
  const saved = (await store.events('good')).find(e => e.body.label)!.body
  const { owner } = (await store.run('good'))!.report as { owner: string }
  expect([saved.account, lapAccount(admin, String(saved.label)).publicKey()]).toEqual([owner, owner])

  // A lap that breaks off has ended too, or a silent Stellar would look like a server that hangs.
  chain.broken = true
  await store.createRun('bad', request('bad'))
  engine.wake()
  await vi.waitFor(() => expect(engine.lapsOver).toBe(2), 20_000)
  chain.broken = false

  // This one breaks off while our server goes on, so the next hour fetches it.
  const during = await strand('during')
  await abandon(store, 'during', 'our worker hit a problem')
  const hourly = clock.mock.calls.filter(([, ms]) => ms === 3_600_000)
  expect(hourly).toHaveLength(1)
  ;(hourly[0]![0] as () => void)()
  await isHome('during')
  expect([during.sent, during.held.ODEUR]).toEqual([['OUT', 'HOME'], 0n])

  await engine.stop()
  await store.close()
}, 90_000)
