import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { type Chain, list, symbol, u32 } from '@orbit/stellar'
import { Keypair, scValToNative, xdr } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import type { LapReport } from '../src/lap.ts'
import type { Manifest } from '../src/manifest.ts'
import { publishLap, sealLap, verifyLap } from '../src/receipt.ts'

const [a, b, c] = [Keypair.random(), Keypair.random(), Keypair.random()]
const report = { state: 'COMPLETED', startedLedger: 5, legs: [{ ledger: 7 }], accounting: { deployed: '10000000' } } as unknown as LapReport
const manifest = { registry: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC' } as Manifest

/** A registry that needs two votes. `lost` cannot sign at all. `mute` signs, and we never hear that it landed. */
async function publish({ lost = [], mute = [] }: { lost?: Keypair[]; mute?: Keypair[] }, about = report, told: unknown[] = []) {
  const votes: string[] = []
  const chain = {
    send: async (who: Keypair, { body }: xdr.Operation) => {
      const called = body.type === 'invokeHostFunction' ? body.invokeHostFunctionOp.hostFunction : null
      if (called?.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a call')
      told.push((scValToNative(called.invokeContract.args[1]!) as { health: number }).health)
      if (lost.includes(who)) throw new Error('this key is gone')
      if (votes.length === 2) throw new Error('it is already known')
      votes.push(who.publicKey())
      if (mute.includes(who)) throw new Error('no answer')
      return { value: votes.length === 2 }
    },
    read: async () => (votes.length === 2 ? { measured_ledger: 7 } : null),
  } as unknown as Chain
  await publishLap(chain, manifest, about, { 'manifest.json': '{}' }, [a, b, c])
  return votes
}

it('publishes a lap with any two reporters, and asks no third when two will do', async () => {
  const names = (...who: Keypair[]) => who.map(k => k.publicKey())
  expect(await publish({})).toEqual(names(a, b))
  expect(await publish({ lost: [a] })).toEqual(names(b, c))
  expect(await publish({ lost: [b] })).toEqual(names(a, c))
  expect(await publish({ mute: [b] })).toEqual(names(a, b))
})

it('tells other contracts nothing when the fault was ours', async () => {
  const about = async (state: LapReport['state'], fault: 'route' | 'ours' | null) => {
    const told: unknown[] = []
    await publish({}, { ...report, state, stoppedAt: fault && ({ fault } as LapReport['stoppedAt']) }, told)
    return told
  }
  // 1 is "it came home" and 2 is "it did not".
  expect(await about('COMPLETED', null)).toEqual([1, 1])
  expect(await about('PARTIAL', 'route')).toEqual([2, 2])
  expect(await about('PARTIAL', 'ours')).toEqual([])
})

it('says so when only one reporter is left', async () => {
  await expect(publish({ lost: [a, b] })).rejects.toThrow('this key is gone')
})

/** What our guard answered, and what Stellar's ledger keeps of it: a fingerprint. */
const saying = (code: number) =>
  new xdr.InvokeHostFunctionSuccessPreImage({ returnValue: list([symbol('Refused'), u32(code)]), events: [] }).toXDR('base64')
const keptOf = (words: string) => {
  const print = createHash('sha256').update(Buffer.from(words, 'base64')).digest('hex')
  return Buffer.from(`${'0'.repeat(24)}000000010000000000000018${'0'.repeat(8)}${print}${'0'.repeat(8)}`, 'hex').toString('base64')
}
const key = generateKeyPairSync('ed25519').privateKey
const evidenceKey = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64')
const [OUT, HOME, NO] = ['aa'.repeat(32), 'bb'.repeat(32), 'cc'.repeat(32)]
afterEach(() => void vi.unstubAllGlobals())

/** Checks a lap that says `code`, when our guard really said `said`. Stellar's servers no longer remember it, but the ledger does. */
async function check({ code = 14, said = 14, words = '', kept = {} as Record<string, string> }) {
  const move = (from: string, to: string, amount: string) => ({ from, to, amount })
  const moves = {
    [OUT]: [move('me', 'A', '1'), move('A', 'me', '0.9')],
    [HOME]: [move('me', 'C', '0.9'), move('C', 'me', '0.8')],
    [NO]: [],
  }
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'GET') {
      const [, hash, more] = /transactions\/(\w+)(\/operations)?/.exec(request.url)!
      const records = [{ transaction_successful: true, asset_balance_changes: moves[hash!] }]
      return Response.json(more ? { _embedded: { records } } : { successful: true, result_xdr: keptOf(saying(said)) })
    }
    const { id, method } = (await request.json()) as { id: number; method: string }
    const network = { passphrase: 'Test SDF Network ; September 2015' }
    return Response.json({ jsonrpc: '2.0', id, result: method === 'getNetwork' ? network : { status: 'NOT_FOUND', latestLedger: 9 } })
  })
  const legs = [
    { name: 'out', hash: OUT, paid: '10000000', received: '9000000' },
    { name: 'home', hash: HOME, paid: '9000000', received: '8000000' },
  ]
  const refusal = { hash: NO, ledger: 7, code, ...(words && { words }) }
  const flown = { ...report, runId: 'x', owner: 'me', legs, refusal, accounting: { deployed: '10000000', returned: '8000000' } }
  const ours = { policy: 'P', guard: 'G', pools: {}, assets: {} } as unknown as Manifest
  const lap = sealLap(ours, flown as unknown as LapReport, [], key)
  const verdicts = await verifyLap(lap, { evidenceKey }, kept)
  return Object.fromEntries(Object.entries(verdicts).filter(([, verdict]) => verdict !== 'verified'))
}

it('checks why the last trade was refused, long after the servers forgot it', async () => {
  expect(await check({ words: saying(14) })).toEqual({})
  // A receipt that was signed without the words. They count from anywhere, because the ledger has their fingerprint.
  expect(await check({ kept: { [NO]: saying(14) } })).toEqual({})
  expect(await check({})).toEqual({ 'refusal cccccccc, code 14': 'forgotten' })
  expect(await check({ words: saying(14), said: 12 })).toEqual({ 'refusal cccccccc, code 14': 'mismatch' })
  expect(await check({ words: saying(12), said: 12 })).toEqual({ 'refusal cccccccc, code 14': 'mismatch' })
})

it('does not call a lap complete when our guard refused the last trade for another reason', async () => {
  expect(await check({ code: 12, said: 12, words: saying(12) })).toEqual({ 'refused for losing too much': 'mismatch' })
})
