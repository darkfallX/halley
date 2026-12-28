import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { Account, Keypair, Operation, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { expect, it, vi } from 'vitest'
import { verifyBundle } from '@orbit/evidence'
import type { Manifest } from '@orbit/routes'
import { type Chain, Refused, TESTNET, list, patient, symbol, u32 } from '@orbit/stellar'
import { Bench, SCENARIOS, type Scenario, experiment, sealExperiment, verifyExperiment } from '../src/index.ts'
import { reportShop } from '../src/waiting.ts'

const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
const keys = { admin: Keypair.random(), issuer: Keypair.random() }
const seed = '00112233445566aa'
/** Answers "yes" to everything and writes down what it was asked to send. */
function pretend() {
  const sent: unknown[] = []
  const made = StrKey.encodeContract(randomBytes(32))
  const chain = {
    fund: async () => {},
    sendClassic: async () => ({ hash: 'a'.repeat(64), value: null }),
    send: async (_: Keypair, op: ReturnType<typeof Operation.invokeContractFunction>) => (
      sent.push(op), { hash: 'b'.repeat(64), value: made }
    ),
  } as unknown as Chain
  return { chain, sent, made }
}

it('breaks only what it made itself', async () => {
  const { chain, sent, made } = pretend()
  const b = new Bench({ chain, manifest, keys, seed })
  const shared = [
    ...Object.values(manifest.pools),
    ...manifest.feeds,
    manifest.policy,
    manifest.guard,
    manifest.registry,
    manifest.treasury,
    ...Object.values(manifest.assets),
  ]
  for (const target of [...shared, made]) await expect(b.break(target, 'drain', [u32(9_000)], 'x')).rejects.toThrow('did not make it')
  await expect(b.restore(manifest.pools.A, 'drain', [], 'x')).rejects.toThrow('did not make it')
  await expect(b.price(manifest.feeds[0]!, 1n, 0, 'x', 'fault')).rejects.toThrow('not one of our price feeds')
  expect(sent).toEqual([])
  await b.create('lab-pool', 'a pool')
  await b.break(made, 'drain', [u32(9_000)], 'drained')
  expect(sent).toHaveLength(2)
  // Even if a shared address somehow got on its list, it still refuses.
  b.made['the public pool'] = manifest.pools.A
  await expect(b.break(manifest.pools.A, 'drain', [u32(9_000)], 'x')).rejects.toThrow('did not make it')
  expect(sent).toHaveLength(2)
})

const scenario = (run: Scenario['run']): Scenario => ({
  id: 'x',
  title: '',
  fault: '',
  expect: '',
  touches: '',
  seconds: 1,
  limits: ['one limit'],
  run,
})
const go = (run: Scenario['run']) => experiment(scenario(run), { chain: pretend().chain, manifest, keys, seed })

it('never says "as expected" unless something was checked and all of it held', async () => {
  const yes = (b: Bench) => b.check('halley', 'a', 1, 1, 'read')
  const no = (b: Bench) => b.check('halley', 'b', 1, 2, 'read')
  expect((await go(async b => void yes(b))).state).toBe('as expected')
  expect((await go(async b => void (yes(b), no(b)))).state).toBe('not as expected')
  expect((await go(async () => {})).state).toBe('could not finish')
  const broke = await go(async b => {
    yes(b)
    throw new Error('the network went away')
  })
  expect(broke).toMatchObject({ state: 'could not finish', problem: 'the network went away' })
  expect((await go(async b => (no(b), Promise.reject(new Error('x'))))).state).toBe('not as expected')
})

it('says it could not finish when our own connection was too slow, and judges nobody', async () => {
  // Our prices were too old by the time the guard was asked, so its answer is about us.
  const slow = await go(async b => void b.check('halley', 'a', 14, b.inTime(14, 12), 'simulated'))
  expect(slow).toMatchObject({ state: 'could not finish', checks: [], problem: expect.stringContaining('our connection was too slow') })
  const refused = (code: number, by?: string) => go(() => Promise.reject(new Refused(`refused with code ${code}`, code, by)))
  expect((await refused(1)).problem).toContain('our connection was too slow')
  expect((await refused(14)).problem).toContain('it would lose too much')
  expect((await refused(10, manifest.assets.ODUSD)).problem).toBe('refused with code 10')

  // Some stories make a price late on purpose. And any other wrong answer is still wrong.
  expect((await go(async b => void b.check('halley', 'a', 12, b.inTime(12, 12), 'simulated'))).state).toBe('as expected')
  expect((await go(async b => void b.check('halley', 'a', 14, b.inTime(14, 0), 'simulated'))).state).toBe('not as expected')
})

it('writes a refusal down only when the guard could judge', async () => {
  const answers = (code: number) =>
    Object.assign(pretend().chain, {
      ledger: async () => 1,
      balance: async () => 0n,
      read: async (_: string, method: string) => (method === 'active_policy' ? [1, null] : method === 'reserves' ? [0n, 0n] : 0n),
      send: async () => ({ hash: 'c'.repeat(64), value: ['Refused', code], words: 'what it said' }),
    })
  const asked = (code: number) =>
    experiment(
      scenario(async b => {
        const venue = manifest.pools.A
        await b.refused('halley', Keypair.random(), { route: 'OUT', venue, amount: 1n }, 14, 'A trade')
      }),
      { chain: answers(code), manifest, keys, seed },
    )
  const good = await asked(14)
  expect(good).toMatchObject({ state: 'as expected', problem: null })
  expect(good.checks.map(c => [c.proof, c.words])).toEqual([
    ['recorded refusal', 'what it said'],
    ['read', undefined],
  ])
  expect(await asked(12)).toMatchObject({ state: 'could not finish', checks: [] })
  expect((await asked(13)).state).toBe('not as expected')
})

it('asks again with new prices when ours had become too old, and writes down only the last answer', async () => {
  const [who, order] = [Keypair.random(), { route: 'OUT', venue: manifest.pools.A, amount: 1n }]
  /** A guard that calls our prices too old the first `late` times that it is asked. */
  const asked = async (late: number, trial: (b: Bench) => Promise<unknown>) => {
    const seen = { asked: 0, renewed: 0, written: 0 }
    const answer = () => (seen.asked++ < late ? 12 : 14)
    const chain = Object.assign(pretend().chain, {
      ledger: async () => 1,
      balance: async () => 0n,
      read: async (_: string, method: string) => {
        if (method === 'preview') throw new Refused('x', answer(), manifest.guard)
        return method === 'active_policy' ? [1, null] : method === 'reserves' ? [0n, 0n] : 0n
      },
      send: async (_: Keypair, op: xdr.Operation) => {
        const asks = (method: string) => JSON.stringify(op).includes(`"${method}"`)
        const value = asks('check_and_record') ? ['Refused', answer()] : pretend().made
        if (asks('execute_exact_in') && answer() === 12) throw new Refused('x', 12, manifest.guard)
        seen.renewed += Number(asks('set'))
        seen.written += Number(asks('check_and_record') || asks('execute_exact_in'))
        return { hash: 'c'.repeat(64), value }
      },
    })
    const run: Scenario['run'] = async b => {
      await b.feed('a feed')
      seen.renewed = 0
      await trial(b)
    }
    return [(await experiment(scenario(run), { chain, manifest, keys, seed })).state, seen]
  }
  const refused = (code: number) => (b: Bench) => b.refused('halley', who, order, code, 'A trade')
  expect(await asked(2, refused(14))).toEqual(['as expected', { asked: 4, renewed: 2, written: 1 }])
  expect(await asked(9, refused(14))).toEqual(['could not finish', { asked: 3, renewed: 2, written: 0 }])
  // When old prices are what the trial is about, that is the answer, and nothing makes them new.
  expect(await asked(9, refused(12))).toEqual(['as expected', { asked: 1, renewed: 0, written: 1 }])
  const trade = await asked(2, b => b.guarded('halley', who, order, 0n, 'A trade'))
  expect(trade).toEqual(['as expected', { asked: 3, renewed: 2, written: 1 }])
})

it('counts the age of a price from when it was set, not from when we heard about it', async () => {
  let now = 1_800_000_000_000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  const { chain, sent } = pretend()
  const send = chain.send.bind(chain)
  // The network sets the price at once. We hear of it 25 seconds later.
  chain.send = async (...ask: Parameters<Chain['send']>) => {
    const done = await send(...ask)
    now += 25_000
    return done
  }
  const b = new Bench({ chain, manifest, keys, seed })
  await b.feed('a feed')
  const before = sent.length
  await b.fresh()
  expect(sent.length - before).toBe(1)
  await b.fresh()
  expect(sent.length - before).toBe(2)
  clock.mockRestore()
})

it('adds nothing to the story after it is over', async () => {
  let kept: Bench | undefined
  const report = await go(async b => void ((kept = b), b.say('lab', 'see', 'one'), b.check('lab', 'a', 1, 1, 'read')))
  expect(() => kept!.say('lab', 'see', 'two')).toThrow('over')
  expect(report.timeline).toHaveLength(1)
})

it('seals a report so that one changed word shows', async () => {
  const key = generateKeyPairSync('ed25519').privateKey
  const bundle = sealExperiment(await go(async b => void b.check('halley', 'code', 14, 14, 'recorded refusal')), key)
  expect(Object.values(verifyBundle(bundle)).includes('mismatch')).toBe(false)
  expect(
    verifyBundle({ ...bundle, 'experiment.json': bundle['experiment.json']!.replace('"found":"14"', '"found":"16"') })['experiment.json'],
  ).toBe('mismatch')
})

/** What Stellar's server said about a trade that it undid for real. The code stands at byte 80. */
const WHY_UNDONE =
  'AAAAAAAAAAAAAAABUC0gt6ZIixt2B2n+cVMib9UN912TU49S6AK3WYOoioQAAAACAAAAAAAAAAIAAAAPAAAABWVycm9yAAAAAAAAAgAAAAAAAAAMAAAADgAAADZlc2NhbGF0aW5nIE9rKFNjRXJyb3JUeXBlOjpDb250cmFjdCkgZnJhbWUtZXhpdCB0byBFcnIAAA=='
/** Checks a trial whose guard refused with code 14, and one trade that Stellar undid with code 8. */
async function lookedUp({ found = '14', words = '', kept = {} as Record<string, string>, remembers = null as null | number }) {
  const [refusal, undone] = ['cc'.repeat(32), 'dd'.repeat(32)]
  const answer = new xdr.InvokeHostFunctionSuccessPreImage({ returnValue: list([symbol('Refused'), u32(14)]), events: [] }).toXDR('base64')
  const print = createHash('sha256').update(answer, 'base64').digest('hex')
  const ledger = Buffer.from(`${'0'.repeat(24)}000000010000000000000018${'0'.repeat(8)}${print}${'0'.repeat(8)}`, 'hex').toString('base64')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'GET') return Response.json({ successful: request.url.includes(refusal), result_xdr: ledger })
    const { id, method } = (await request.json()) as { id: number; method: string }
    return Response.json({ jsonrpc: '2.0', id, result: method === 'getNetwork' ? { passphrase: TESTNET.passphrase } : asked() })
  })
  const asked = () => {
    if (remembers === null) return { status: 'NOT_FOUND', latestLedger: 9 }
    const why = Buffer.from(WHY_UNDONE, 'base64')
    why.writeUInt32BE(remembers, 80)
    const sender = new Account(Keypair.random().publicKey(), '0')
    const builder = new TransactionBuilder(sender, { fee: '100', networkPassphrase: TESTNET.passphrase })
    return {
      status: 'FAILED',
      latestLedger: 9,
      ledger: 7,
      envelopeXdr: builder
        .addOperation(Operation.bumpSequence({ bumpTo: '1' }))
        .setTimeout(0)
        .build()
        .toXDR(),
      resultXdr: 'AAAAAAAAVtf/////AAAAAQAAAAAAAAAY/////gAAAAA=',
      resultMetaXdr: 'AAAAAAAAAAA=',
      diagnosticEventsXdr: [why.toString('base64')],
    }
  }
  const report = await go(async b => {
    b.check('halley', 'too large', 14, found, 'recorded refusal', refusal, words)
    b.check('halley', 'too much', 8, 8, 'failed on-chain', undone)
  })
  const key = generateKeyPairSync('ed25519').privateKey
  const sealed = sealExperiment(report, key)
  const rows = await verifyExperiment(sealed, { evidenceKey: JSON.parse(sealed['manifest.json']!).publicKey }, kept)
  vi.unstubAllGlobals()
  return { answer, rows: rows.filter(r => /too/.test(r.what)).map(r => r.verdict), refusal }
}

it('checks a refusal for good, and an undone trade for as long as somebody remembers why', async () => {
  const { answer, rows, refusal } = await lookedUp({ remembers: 8 })
  expect(rows).toEqual(['forgotten', 'verified'])
  expect((await lookedUp({ words: answer })).rows).toEqual(['verified', 'forgotten'])
  expect((await lookedUp({ kept: { [refusal]: answer } })).rows).toEqual(['verified', 'forgotten'])
  expect((await lookedUp({ words: answer, found: '12', remembers: 9 })).rows).toEqual([
    'mismatch: Stellar says 14',
    'mismatch: Stellar says 9',
  ])
})

it('really loses an answer, also inside a server that asks everyone again', async () => {
  const shop = await reportShop(async order => order === 'paid')
  // Halley's server does this for the whole program, because other people's libraries give up too soon.
  vi.stubGlobal('fetch', patient(fetch, { waitMs: 1 }))
  try {
    shop.loseNextAnswer('paid')
    await expect(shop.collect('paid')).rejects.toThrow('no answer')
    expect(await shop.collect('paid')).toBe('Report for order paid')
    await expect(shop.collect('another')).rejects.toThrow('the shop answered 402')
  } finally {
    vi.unstubAllGlobals()
    await shop.close()
  }
})

it('covers all 12 faults and the real loss, and says what each does not show', () => {
  expect(SCENARIOS.map(s => s.id)).toEqual([
    'real-swap',
    'small-versus-large',
    'poor-execution',
    'bad-prices',
    'shrinking-pool',
    'locked-savings',
    'slow-bridge',
    'lost-answer',
    'revoked-agent',
    'lost-connection',
    'killed-worker',
    'everything-at-once',
    'worried-treasury',
  ])
  for (const s of SCENARIOS) expect([s.id, s.limits.length > 0 && s.touches.length > 0]).toEqual([s.id, true])
})

it('cannot be reached from the code that watches the real network', async () => {
  for (const name of ['mirror', 'market', 'routes', 'history', 'stellar', 'domain', 'sdk']) {
    for (const file of await readdir(`packages/${name}/src`))
      expect([file, (await readFile(`packages/${name}/src/${file}`, 'utf8')).includes('@orbit/lab')]).toEqual([file, false])
  }
})

it('has no fault switch in the contracts that hold or guard money', async () => {
  for (const name of ['orbit-guard', 'orbit-policy', 'orbit-registry', 'orbit-consumer'])
    expect(await readFile(`contracts/${name}/src/lib.rs`, 'utf8')).not.toMatch(/set_short_delivery|fn drain|fn set_open/)
  for (const name of (await readdir('contracts')).filter(n => n.startsWith('lab-')))
    expect([name, /fn __constructor[^}]*lab_only\(&env\)/.test(await readFile(`contracts/${name}/src/lib.rs`, 'utf8'))]).toEqual([
      name,
      true,
    ])
})
