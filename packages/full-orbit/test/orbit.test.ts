import { generateKeyPairSync } from 'node:crypto'
import { expect, it } from 'vitest'
import { canonical } from '@orbit/domain'
import { type Bundle, sealBundle } from '@orbit/evidence'
import { LEGS, PLACES, buildReport, next, sealOrbit, verdictOf, verifyOrbit } from '../src/index.ts'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const evidenceKey = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
type Part = Parameters<typeof buildReport>[0][number]
const ONE = '10000000'

function trip(
  name: string,
  dollar: { arrived: string; left: string | null; setAside?: string; account?: string } | null,
  state = 'COMPLETED',
): Part {
  const report = {
    state,
    name,
    missing: [],
    problem: state === 'COMPLETED' ? null : 'the app said no',
    dollar: dollar && { account: 'GDOLLAR', setAside: '0', ...dollar },
    steps: [
      {
        tx: {
          network: 'testnet',
          hash: `h-${name}`,
          ok: true,
          moves: [
            { who: 'x', coin: 'USDC:G', atoms: '-5' },
            { who: 'y', coin: 'USDC:G', atoms: '5' },
          ],
        },
      },
      { tx: null },
    ],
  }
  return {
    id: `id-${name}`,
    name,
    state,
    report,
    bundle: sealBundle({ runId: name, network: 'testnet' }, { 'journey.json': canonical(report) }, privateKey),
  }
}
const trial = (name: string, state = 'as expected'): Part => {
  const report = { state, timeline: [{ hash: 'a' }, { hash: 'a' }, { hash: 'b' }, {}], problem: null }
  return {
    id: `id-${name}`,
    name,
    state,
    report,
    bundle: sealBundle({ runId: name, network: 'testnet' }, { 'experiment.json': canonical(report) }, privateKey),
  }
}
const lap = (): Part => {
  const report = {
    state: 'COMPLETED',
    stoppedAt: null,
    refusal: null,
    legs: [
      { name: 'out', hash: 'l1', paid: '10', received: '9' },
      { name: 'home', hash: 'l2', paid: '9', received: '8' },
    ],
  }
  return {
    id: 'id-lap',
    name: 'lap',
    state: 'COMPLETED',
    report,
    bundle: sealBundle({ runId: 'lap', network: 'testnet' }, { 'report.json': canonical(report) }, privateKey),
  }
}
const all = (): Part[] => [
  trip('exchange', { arrived: ONE, left: ONE, setAside: '170000000' }),
  trip('choose', { arrived: ONE, left: '9900000' }),
  trip('lend', { arrived: '9900000', left: '9800000' }),
  trip('cross', { arrived: '9800000', left: '8471310' }),
  lap(),
  ...['services', 'private', 'agent', 'restricted'].map(n => trip(n, null)),
  ...['reroute', 'february', 'august'].map(n => trial(n)),
]
const about = { runId: 'r', startedAt: 'a', endedAt: 'b', health: null, halted: null }
const files = (parts: Part[], o = about) => ({
  ...sealOrbit(buildReport(parts, o), [], privateKey),
  ...Object.fromEntries(parts.flatMap(p => Object.entries(p.bundle ?? {}).map(([n, t]) => [`${p.name}/${n}`, t]))),
})
const wrong = async (f: Bundle) =>
  (await verifyOrbit(f, evidenceKey, async () => [])).filter(r => r.verdict !== 'verified').map(r => `${r.what} ${r.verdict}`)

it('starts what can start, and lets the dollar move on only once it is back', () => {
  const ids = (parts: Part[]) => next(parts).map(l => l.id)
  expect(ids([])).toEqual(LEGS.filter(l => !l.after.length).map(l => l.id))
  const others = all().filter(p => !LEGS.find(l => l.id === p.name)!.carries)
  expect(ids([...others, { ...trip('exchange', null), state: 'RUNNING', report: null, bundle: null }])).toEqual([])
  expect(ids([...others, trip('exchange', { arrived: ONE, left: ONE })])).toEqual(['choose'])
  expect(ids([...others, trip('exchange', { arrived: ONE, left: null }, 'PARTIAL')])).toEqual([])
  expect(ids([...others, trip('exchange', { arrived: ONE, left: '0' })])).toEqual([])
})

it('follows one dollar to the end, and keeps every coin apart', () => {
  const r = buildReport(all(), about)
  expect(r).toMatchObject({
    state: 'COMPLETED',
    counts: { eligible: 12, attempted: 12, completed: 12 },
    dollar: { account: 'GDOLLAR', started: ONE, ended: '8471310', stoppedAt: null, setAside: '170000000' },
    pending: [],
  })
  expect(r.totals).toEqual([
    { network: 'testnet', coin: 'ODEUR', decimals: 7, transactions: 2, sent: '9', received: '9' },
    { network: 'testnet', coin: 'ODUSD', decimals: 7, transactions: 2, sent: '10', received: '8' },
    { network: 'testnet', coin: 'USDC:G', decimals: 7, transactions: 8, sent: '40', received: '40' },
  ])
  expect(r.legs.find(l => l.id === 'reroute')!.transactions).toBe(2)
})

it('says exactly where the dollar stopped, and what never set off', () => {
  const parts = [
    ...all().filter(p => !['choose', 'lend', 'cross'].includes(p.name)),
    trip('choose', { arrived: ONE, left: null }, 'PARTIAL'),
  ]
  const r = buildReport(parts, about)
  expect([r.state, r.counts, r.dollar!.stoppedAt, r.dollar!.ended]).toEqual([
    'PARTIAL',
    { eligible: 12, attempted: 10, completed: 9 },
    'choose',
    null,
  ])
  expect(r.legs.find(l => l.id === 'choose')).toMatchObject({ result: 'stopped', why: 'the app said no' })
  expect(r.legs.find(l => l.id === 'lend')).toMatchObject({
    result: 'not started',
    why: 'the dollar did not come back from "Trade it where our guard allows"',
  })
  expect(r.remaining[0]).toContain('did not come back')
})

it('never blames an app for our own fault', () => {
  const ours = trip('choose', { arrived: ONE, left: null }, 'PARTIAL')
  ours.report = { ...ours.report, problem: 'On our side: we lost our own connection' }
  const r = buildReport([...all().filter(p => !['choose', 'lend', 'cross'].includes(p.name)), ours], about)
  expect(r.legs.find(l => l.id === 'choose')).toMatchObject({ result: 'could not finish', why: 'On our side: we lost our own connection' })
  expect(r.remaining.join()).not.toContain('our worker stopped part way')
})

it('says whether the dollar got home, and names an app only when the app stopped it', () => {
  const without = (...gone: string[]) => all().filter(p => !gone.includes(p.name))
  const ours = trip('lend', { arrived: '9900000', left: null }, 'PARTIAL')
  ours.report = { ...ours.report, problem: 'On our side: we lost our own connection' }
  const verdict = (parts: Part[], halted: string | null = null) => verdictOf(buildReport(parts, { ...about, halted } as never))
  expect(verdict(all())).toEqual({ how: 'home', place: null, why: null })
  // What goes wrong beside the dollar does not stop the dollar.
  expect(verdict([...without('private', 'august'), trip('private', null, 'PARTIAL'), trial('august', 'not as expected')])).toMatchObject({
    how: 'home',
  })
  const stopped = trip('lend', { arrived: '9900000', left: null }, 'PARTIAL')
  expect(verdict([...without('lend', 'cross'), stopped])).toEqual({ how: 'stopped', place: 'Blend', why: 'the app said no' })
  expect(verdict([...without('lend', 'cross'), ours])).toMatchObject({ how: 'our fault', place: 'Blend' })
  expect(verdict(without('lend', 'cross'), 'the orbit was cancelled')).toEqual({
    how: 'not sent',
    place: 'Blend',
    why: 'the orbit was cancelled',
  })
  expect(LEGS.filter(l => l.kind === 'trip' && l.route !== 'R01').map(l => l.id)).toEqual(Object.keys(PLACES))
})

it('is blocked, not finished, when the public dollar had stopped', () => {
  const r = buildReport([], { ...about, halted: 'the public dollar is not home' })
  expect([r.state, r.counts.attempted, r.legs[0]!.why, r.dollar]).toEqual(['BLOCKED', 0, 'the public dollar is not home', null])
  expect(r.legs[1]!.why).toBe('it comes after "Change the dollar and change it back", which never set off')
})

it('can be checked by someone else from the files alone', async () => {
  expect(await wrong(files(all()))).toEqual([])
  expect(await wrong(files([], { ...about, halted: 'cancelled' } as never))).toEqual([])
  const lost: Part = { id: 'x', name: 'choose', state: 'RECOVERY_REQUIRED', report: null, bundle: null }
  const broken = [...all().filter(p => !['choose', 'lend', 'cross'].includes(p.name)), lost]
  expect(await wrong(files(broken))).toEqual([])
  // It was given the dollar and never reported back, so nobody may say that the dollar came home.
  expect(buildReport(broken, about)).toMatchObject({
    state: 'PARTIAL',
    dollar: { started: ONE, ended: null, stoppedAt: 'choose' },
    pending: [],
  })
})

it('catches a swapped, missing or changed leg, and a dollar that was not the same one', async () => {
  const good = files(all())
  const other = trip('choose', { arrived: ONE, left: '9900001' }).bundle!
  expect(
    (await wrong({ ...good, 'choose/journey.json': other['journey.json']!, 'choose/manifest.json': other['manifest.json']! }))[0],
  ).toBe('choose: is the receipt that this orbit names mismatch')
  const { 'agent/manifest.json': _, ...missing } = good
  expect((await wrong(missing))[0]).toBe('agent: is the receipt that this orbit names missing')
  expect(await wrong({ ...good, 'orbit.json': good['orbit.json']!.replace('"completed":12', '"completed":11') })).toEqual([
    'orbit.json mismatch',
  ])
  const switched = all().map(p => (p.name === 'lend' ? trip('lend', { arrived: '9900000', left: '9800000', account: 'GOTHER' }) : p))
  expect(await wrong(files(switched))).toEqual(['one account held the dollar through 4 legs mismatch'])
  const grown = all().map(p => (p.name === 'lend' ? trip('lend', { arrived: ONE, left: '9800000' }) : p))
  expect(await wrong(files(grown))).toEqual(['"lend" set off with exactly what "choose" brought back mismatch'])
})

it('counts dollars on Arc in their own six decimals', () => {
  const crossing = trip('cross', { arrived: ONE, left: ONE })
  const report = structuredClone(crossing.report) as { steps: { tx: { network: string } | null }[] }
  report.steps[0]!.tx!.network = 'arc-testnet'
  expect(buildReport([{ ...crossing, report }], about).totals).toMatchObject([{ network: 'arc-testnet', decimals: 6 }])
})
