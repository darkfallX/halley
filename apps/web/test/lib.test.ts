import { comparison } from '../src/lib/comparison.ts'
import savedQuote from '../../../evidence/mainnet/2026-12-26-send-go.json' with { type: 'json' }
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { canonical as serverCanonical } from '@orbit/domain'
import type { CapacityCandidate, CapacityReport, JourneyInfo, Loss, MaySend, RuleReplay, Run, RunEvent, Status } from '@orbit/sdk'
import { describe, expect, it, vi } from 'vitest'
import { HALLEY, canonical, checkFiles, claims, lookUp } from '../src/lib/check.ts'
import { amountIn, atomsOf } from '../src/lib/ask.ts'
import { ago, coins, commas, day, howLong, tally } from '../src/lib/format.ts'
import { about } from '../src/parts/Week.tsx'
import { fit, lossOf, mostOf, roomiest, standing } from '../src/lib/limits.ts'
import { lostBy, sayingAt } from '../src/lib/playback.ts'
import { type Progress, fresh, learn, whereNow } from '../src/lib/progress.ts'
import { crc32, zip } from '../src/lib/zip.ts'
import { way, wayEnded } from '../src/lib/way.ts'
import { words } from '../src/parts/Last.tsx'
import { ORBIT as ORBIT_ID } from '../src/words.ts'

// It changes the page as soon as it is loaded, and there is no page here.
vi.mock('../src/lib/theme.ts', () => ({}))
const ORBIT = `evidence/orbits/${ORBIT_ID}`
function read(folder: string) {
  const files: Record<string, string> = {}
  for (const f of readdirSync(folder, { recursive: true, withFileTypes: true }))
    if (f.isFile())
      files[relative(folder, join(f.parentPath, f.name)).replaceAll('\\', '/')] = readFileSync(join(f.parentPath, f.name), 'utf8')
  return files
}

it('writes amounts without losing a digit', () => {
  expect(coins('9905639')).toBe('0.9905639')
  expect(coins('279167771269', 2)).toBe('27,916.77')
  expect(coins('-5000000')).toBe('-0.5')
  expect(coins(10_000_000n)).toBe('1')
})
it('writes times plainly', () => {
  expect([5, 90, 3_700, 90_000].map(howLong)).toEqual(['5 s', '1 min 30 s', '1 h', '1 day'])
  expect(ago('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:03:24Z'))).toBe('3 min ago')
})
it('says "every time" only when it was every time', () => {
  const since = '2026-12-25T01:55:00Z'
  const said = (due: number, home: number, neverLeft = 0) => tally({ since, due, home, neverLeft }).join(' ')
  expect(said(1_204, 1_204)).toBe('Due home 1,204 times since 25 December. Came home every time.')
  expect(said(1_204, 1_203)).toBe('Due home 1,204 times since 25 December. Came home 1,203 times.')
  expect(said(9, 5, 3)).toBe('Due home 9 times since 25 December. Came home 5 times. Never left 3 times.')
  expect(said(1, 1)).toBe('Due home once since 25 December. Came home once.')
  expect(said(1, 0, 1)).toBe('Due home once since 25 December. Came home 0 times. Never left once.')
})

const events = readFileSync('evidence/13b2e1f8-0bf0-424b-b950-aa9ca491421c/events.ndjson', 'utf8')
  .trim()
  .split('\n')
  .map(l => JSON.parse(l) as RunEvent)
it('the dot passes each part in order, and only when the dollar really has', () => {
  let p = fresh
  const stops = events.map(e => Number(way('R01', (p = learn(p, e))).at))
  expect(stops).toEqual([...stops].sort((a, b) => a - b))
  expect(stops[0]).toBe(0)
  expect(stops.at(-1)).toBe(5)
  const sent = events.findIndex(e => e.body.to === 'SUBMITTED')
  // Before that it is still at the prices. From here on, it is in Pool A.
  expect(stops[sent - 1]).toBeLessThan(1)
  expect(stops[sent]).toBe(1.5)
})
it('breaks the ring only where something out there stopped the dollar', () => {
  const lap = (stoppedAt: object | null, more = {}) =>
    ({ route: 'R01', cancelled: false, report: { stoppedAt }, ...more }) as unknown as Run
  const over: Progress = { ...fresh, done: true, state: 'PARTIAL', now: 1, steps: [{ to: 'CHECKED' }, { to: 'SUBMITTED' }] }
  const stop = { fault: 'route', step: 'home', venueName: 'Pool C', reason: 'it paid too little' }
  expect(wayEnded(lap(stop), over)).toEqual({ parts: 5, at: 3, broken: 3 })
  expect(wayEnded(lap({ ...stop, found: { place: 'Price 1', says: 'Price 1 is wrong.' } }), over).broken).toBe(0)
  // We looked, and cannot tell. Or it was our own fault. Then nobody is blamed.
  for (const nobody of [{ ...stop, found: { place: null, says: 'We cannot tell.' } }, { ...stop, fault: 'ours' }, null])
    expect(wayEnded(lap(nobody), over)).toEqual({ parts: 5, at: 'lost', broken: null })
  expect(wayEnded(lap(stop), { ...over, state: 'COMPLETED' })).toEqual({ parts: 5, at: 5, broken: null })
  expect(wayEnded(lap(null, { cancelled: true }), over).at).toBe(0)
  const trip = {
    route: 'R03',
    cancelled: false,
    report: null,
    journey: { steps: [{ result: 'done' }, { result: 'failed' }], problem: null },
  }
  const info = { steps: [{}, {}, {}] } as unknown as JourneyInfo
  expect(wayEnded(trip as unknown as Run, { ...over, now: 1 }, info)).toEqual({ parts: 3, at: 1, broken: 1 })
})
it('a dollar that stopped never flies home', () => {
  let p = fresh
  for (const e of events.slice(0, 14)) p = learn(p, e)
  p = learn(p, { seq: 99, kind: 'run.state', at: '2026-01-01T00:00:00Z', body: { to: 'PARTIAL', reason: 'our worker stopped' } })
  expect(p).toMatchObject({ done: true, reason: 'our worker stopped' })
  expect(way('R01', p).at).toBeLessThan(5)
})
it('says where a dollar is that we dropped, and that it came home once it did', () => {
  const at = '2026-01-01T00:00:00Z'
  const told = (...all: [string, Record<string, unknown>][]) => all.reduce((p, [kind, body]) => learn(p, { seq: 0, at, kind, body }), fresh)
  const out = (to: string): [string, Record<string, unknown>] => ['step.state', { step: 0, to }]
  const end: [string, Record<string, unknown>] = ['run.state', { to: 'PARTIAL' }]
  const home = { hash: 'abc', received: '9900000', seconds: 3_700 }

  expect(whereNow(told(out('OBSERVED'), end))).toContain('never left')
  // It landed, although we did not see what it brought.
  expect(whereNow(told(out('CONFIRMED'), end))).toContain('still in our own test account')
  expect(whereNow(told(out('UNKNOWN_SUBMISSION'), end))).toContain('do not know')
  for (const late of [
    told(out('CONFIRMED'), end, ['lap.home', home]),
    told(out('CONFIRMED'), ['run.state', { to: 'RECOVERY_REQUIRED' }], ['run.state', { to: 'PARTIAL', late: home }]),
  ]) {
    expect([late.done, late.late, whereNow(late)]).toEqual([true, home, 'Its dollar came home all the same, 1 h after it left.'])
    expect(way('R01', late).at).toBe(5)
  }
  // It turned out that it had never left, so there is no trade home to show.
  const stayed = told(out('EXPIRED'), end, ['lap.home', { hash: null, received: null, seconds: 0 }])
  expect([stayed.late, whereNow(stayed)]).toEqual([null, 'It never left, so nothing was spent.'])
})
it('names the place that stopped the public dollar only when somebody can tell', () => {
  const stop = { step: 'home', venueName: 'Pool C', reason: 'the prices disagree' }
  const says = (found?: object) => {
    const data = { dollar: 'stopped', lastLap: { report: { stoppedAt: { ...stop, found } } } } as unknown as Status
    return words({ data, error: null, lost: false, again: () => {} }, 0).text
  }
  expect(says()).toBe('stopped at Pool C') // an older receipt
  expect(says({ place: 'Price 1', says: 'Price 1 is wrong.' })).toBe('stopped at Price 1')
  expect(says({ place: null, says: 'We cannot tell what it is.' })).toBe('stopped')
})

const candidate = (c: Partial<CapacityCandidate>) =>
  ({
    id: 'a',
    name: 'Pool A',
    points: [],
    passing: [],
    largestPassing: null,
    firstFailing: null,
    certainty: 'exact',
    ...c,
  }) as CapacityCandidate
const report = (...candidates: CapacityCandidate[]) => ({ candidates }) as CapacityReport
it('says that an amount fits only when the answer covers it', () => {
  const exact = candidate({
    passing: [{ from: '1', to: '100' }],
    largestPassing: '100',
    firstFailing: '101',
    points: [{ amount: '100', verdict: 'pass' }] as never,
  })
  expect(fit(report(exact), 50n).answer).toBe('fits')
  expect(fit(report(exact), 101n).answer).toBe('does not fit')
  const sampled = candidate({ ...exact, id: 'b', certainty: 'sampled' })
  expect(fit(report(sampled), 50n).answer).toBe('between')
  expect(fit(report(sampled), 100n).answer).toBe('fits')
})
it('never calls something too much when it does not know', () => {
  const silent = candidate({ certainty: 'incomplete', points: [{ amount: '100', verdict: 'unknown' }] as never })
  expect(fit(report(silent), 100n).answer).toBe('cannot tell')
  expect(fit(report(), 1n).answer).toBe('cannot tell')
  const noLimit = candidate({
    certainty: 'sampled',
    passing: [{ from: '1', to: '100' }],
    largestPassing: '100',
    points: [{ amount: '100', verdict: 'pass' }] as never,
  })
  expect(fit(report(noLimit), 500n).answer).toBe('cannot tell')
  expect(roomiest(report(silent, noLimit))).toBe(noLimit)
})
it('finds what a rule said, second by second', () => {
  const rule = {
    stretches: [
      { from: 10, to: 20, state: 'ok' },
      { from: 20, to: 30, state: 'alarm' },
    ],
  } as RuleReplay
  expect([10, 19, 20, 99].map(t => sayingAt(rule, t)!.state)).toEqual(['ok', 'ok', 'alarm', 'alarm'])
  const losses: Loss[] = [
    { at: 5, what: '', usdc: '3', xlm: '0' },
    { at: 9, what: '', usdc: '0', xlm: '4' },
  ]
  expect(lostBy(losses, 8)).toEqual({ count: 1, usdc: 3n, xlm: 0n })
})

it('writes data for signing exactly as the server does', () => {
  const value = { b: [1, null, 'é'], a: { z: true, y: '"' }, 'a-1': 0 }
  expect(canonical(value)).toBe(serverCanonical(value))
})
it('accepts the recorded Full Orbit, and finds any change to it', async () => {
  const files = read(ORBIT)
  const good = await checkFiles(files)
  expect(good).toHaveLength(13)
  expect(good.every(f => f.signature && Object.values(f.files).every(v => v === 'good'))).toBe(true)
  const cheat = await checkFiles({ ...files, 'orbit.json': files['orbit.json']!.replace('9241850', '9999999'), 'lap/extra.txt': 'x' })
  expect(cheat.find(f => f.folder === '')!.files['orbit.json']).toBe('changed')
  expect(cheat.find(f => f.folder === 'lap/')!.files['extra.txt']).toBe('extra')
  const manifest = JSON.parse(files['manifest.json']!) as { files: Record<string, string> }
  manifest.files['orbit.json'] = '0'.repeat(64)
  expect((await checkFiles({ 'manifest.json': JSON.stringify(manifest) }))[0]!.signature).toBeNull()
})
it('accepts a Full Orbit that was flown and signed behind the public link', async () => {
  const good = await checkFiles(read('evidence/orbits/42498130-6053-4070-ac0b-f1ac444034f9'))
  expect(good).toHaveLength(13)
  expect(good.every(f => f.signature === 'Halley' && Object.values(f.files).every(v => v === 'good'))).toBe(true)
})
it('will not accept a receipt signed by somebody else', async () => {
  const { publicKey } = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
  const other = Buffer.from(await crypto.subtle.exportKey('spki', publicKey)).toString('base64')
  expect((await checkFiles(read(ORBIT), [{ name: 'Somebody', key: other }])).some(f => f.signature)).toBe(false)
  // A copy's own key is accepted beside ours, and the page says whose it was.
  expect((await checkFiles(read(ORBIT), [{ name: 'this site', key: other }, ...HALLEY])).every(f => f.signature === 'Halley')).toBe(true)
})
it('a transaction that says something else is not called good, and silence is not called bad', async () => {
  const [claim] = claims({ 'report.json': JSON.stringify({ legs: [{ hash: 'a'.repeat(64), ledger: 7 }] }) })
  expect(claim).toMatchObject({ network: 'testnet', ledger: 7, ok: null })
  const answer = (status: number, body: object = {}) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }))
  answer(500)
  expect(await lookUp(claim!, 1)).toBe('no answer')
  answer(404)
  expect(await lookUp(claim!, 1)).toBe('not found')
  answer(200, { successful: true, ledger: 8 })
  expect(await lookUp(claim!, 1)).toBe('differs')
  vi.unstubAllGlobals()
})

it("asks a second server for a payment on Arc that Arc's own server has forgotten", async () => {
  const [claim] = claims({
    'journey.json': JSON.stringify({ steps: [{ tx: { network: 'arc-testnet', hash: `0x${'b'.repeat(64)}`, ledger: 9, ok: true } }] }),
  })
  expect(claim!.network).toBe('arc-testnet')
  const asked: string[] = []
  const servers = (own: object, second: object, status = 200) =>
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(new URL(url).host)
      return url.includes('arc.io') ? Response.json(own) : new Response(JSON.stringify(second), { status })
    })
  servers({ result: null }, { result: null })
  expect(await lookUp(claim!, 1)).toBe('not found')
  servers({ result: null }, {}, 429)
  expect(await lookUp(claim!, 1)).toBe('no answer')
  servers({ result: null }, { result: { status: '0x0', blockNumber: '0x9' } })
  expect(await lookUp({ ...claim!, hash: `0x${'c'.repeat(64)}` }, 1)).toBe('differs')
  servers({ result: null }, { result: { status: '0x1', blockNumber: '0x9' } })
  expect(await lookUp(claim!, 1)).toBe('agrees')
  expect(asked.slice(-2)).toEqual(['rpc.testnet.arc.io', 'arc-testnet.drpc.org'])
  vi.unstubAllGlobals()
})

it("holds a contract's no against the fingerprint in Stellar's ledger", async () => {
  // Our guard refused both for real, on 23 December 2026: the first with code 14, the second with code 12.
  const [large, late] = [
    'e1e49f012b2e362a4999aa82e60b6b12f87359e1460976f801214d579a0092b5',
    '212c3cf65f11d71ae158dda6b7c03bcdfd97c5da32c9536e6656308d466bfaa3',
  ]
  const words = JSON.parse(readFileSync('evidence/words.json', 'utf8')) as Record<string, string>
  const result = 'AAAAAAAAHGEAAAAAAAAAAQAAAAAAAAAYAAAAAAdCmFwJCaxGSs8WQMaEMusXqMHwuut20HbptuUNYo6+AAAAAA=='
  vi.stubGlobal('fetch', async () => Response.json({ successful: true, ledger: 6399937, result_xdr: result }))
  const look = (report: object, name = 'report.json') => lookUp(claims({ [name]: JSON.stringify(report) })[0]!, 1)
  const lap = (code: number, said: string | undefined) => look({ refusal: { hash: large, ledger: 6399937, code, words: said } })
  expect(await lap(14, words[large!])).toBe('agrees')
  expect(await lap(12, words[large!])).toBe('differs')
  expect(await lap(12, words[late!])).toBe('differs')
  expect(await lap(14, 'not words at all')).toBe('differs')
  expect(await lap(12, undefined)).toBe('agrees') // Nothing to hold it against, so the page does not show the code either.
  expect(claims({ 'report.json': JSON.stringify({ refusal: { hash: large, code: 12 } }) })[0]!.refused).toBeNull()
  const trial = (found: string) => ({ checks: [{ hash: large, proof: 'recorded refusal', found, words: words[large!] }] })
  expect(await look(trial('14'), 'experiment.json')).toBe('agrees')
  expect(await look(trial('16'), 'experiment.json')).toBe('differs')
  vi.unstubAllGlobals()
})

it('packs files into a zip that can be read back', async () => {
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  const packed = new Uint8Array(await zip({ 'a.txt': 'one', 'b/é.txt': 'two' }).arrayBuffer())
  const view = new DataView(packed.buffer)
  const end = packed.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  expect(view.getUint16(end + 10, true)).toBe(2)
  expect(view.getUint32(view.getUint32(end + 16, true), true)).toBe(0x02014b50)
})

it('lets an answer stand only for its own question, and a "go" only while it holds', () => {
  const question = { from: 'USDC', to: 'EURC', amount: '1000', maxLoss: 0.5 }
  const until = Date.parse('2026-12-26T12:01:00.000Z')
  const said = (answer: MaySend['answer']) =>
    ({ answer, question: { ...question, amount: '1000.0000000' }, validUntil: new Date(until).toISOString() }) as MaySend
  expect(standing(said('go'), question, until - 1)).toBe('go')
  expect(standing(said('go'), question, until)).toBe('too old')
  expect(standing({ ...said('go'), validUntil: 'soon' }, question, until - 1)).toBe('too old')
  expect(standing(said('wait'), question, until)).toBe('wait')
  for (const other of [{ amount: '1001' }, { from: 'XLM' }, { to: 'XLM' }, { maxLoss: 1 }])
    expect(standing(said('go'), { ...question, ...other }, until - 1), JSON.stringify(other)).toBeNull()
  expect(standing(null, question, until - 1)).toBeNull()
})

it('reads an amount as people type it, and nothing else', () => {
  expect(['1,000', ' 2500.5 ', '0.0000001'].map(amountIn)).toEqual(['1000', '2500.5', '0.0000001'])
  for (const none of ['', '0', '0.0', '-5', '1e5', 'ten', '1.23456789', '12345678']) expect(amountIn(none), none).toBeNull()
  expect(atomsOf('2500.5')).toBe(25_005_000_000n)
})

it('says "nothing" only of a place that said no', () => {
  expect(mostOf({ largestPassing: null, certainty: 'incomplete' })).toBe('cannot tell')
  expect(mostOf({ largestPassing: null, certainty: 'sampled' })).toBe('nothing')
  expect(mostOf({ largestPassing: '50', certainty: 'incomplete' })).toBe('50')
})

it('takes the limit out of a link only when it is one', () => {
  expect(['0.2', '3', '1.25'].map(lossOf)).toEqual([0.2, 3, 1.25])
  expect([null, '', '0', '0.00', '3.01', '5', '-1', '1e0', 'x', '0.005'].map(lossOf)).toEqual(Array(10).fill(0.5))
})

it('compares only returned quotes and shows the exact difference for the saved payout', () => {
  const { places } = savedQuote.answer
  const missing = { name: 'missing', why: 'no reply', arrives: null }
  expect(comparison([missing, ...places.slice().reverse()]).spread).toBe(1_050_479_580n)
  expect(comparison([missing, places[0]!]).spread).toBeNull()
  expect(comparison([places[0]!, places[0]!]).spread).toBe(0n)
  expect(comparison([missing]).rows[0]?.amount).toBeNull()
})

describe("numbers and days without the browser's own rules, which are slow to load", () => {
  it('come out the same as with them', () => {
    for (const n of [0, 7, 999, 1_000, 1_825, 25_388, 1_234_567, -1_234.5]) expect(commas(n)).toBe(n.toLocaleString('en-US'))
    for (const atoms of ['3838130228', '10000000000', '15050000', '49999', '50000', '0'])
      expect(about(atoms)).toBe((Number(atoms) / 1e7).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
    for (const at of ['2026-12-24T23:59:59Z', '2026-02-01T00:00:00Z'])
      expect(day(at)).toBe(new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }))
  })
})
