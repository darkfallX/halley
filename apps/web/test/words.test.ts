import { existsSync, readFileSync } from 'node:fs'
import { type ExperimentReport, type Operations, REAL_LOSS } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { homeAs } from '../src/lib/playback.ts'
import { AGAIN, BEFORE, CARDS, EXAM, EXAMPLE, ORBIT, PROOF, THIRTY } from '../src/words.ts'

const money = (atoms: string | number) =>
  (Number(atoms) / 1e7).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

it('the day on the front page is the one that we kept', () => {
  const run = JSON.parse(readFileSync('evidence/runs/public-2026-12-26.json', 'utf8')) as Operations & { hours: number }
  expect(PROOF.day).toContain(`${run.laps.dueAndHome} of ${run.laps.due}`)
  expect(run.hours).toBeGreaterThanOrEqual(24)
})
it('the February price is what the replay says', async () => {
  const { load, replay } = await import('@orbit/history')
  const lap = (await replay(await load('february'))).rules.find(r => r.id === 'lap')!
  const cheap = lap.stretches.find(s => homeAs(s.why) === '0.0099')!
  expect(PROOF.february).toContain('$0.0099')
  expect(cheap.state).toBe('alarm')
  expect(PROOF.february).toContain('replay')
}, 60_000)
it('the exam is the one that was sealed beforehand, and every answer in it counts', () => {
  const { rounds } = JSON.parse(readFileSync('evidence/exam/announced-65.json', 'utf8')) as { rounds: { answer?: object }[] }
  const answers = rounds.filter(r => r.answer).length
  expect(EXAM).toEqual({ of: rounds.length, right: answers, wrong: 0, open: rounds.length - answers })
  expect(EXAM.open).toBe(9)
  expect(readFileSync('evidence/exam/README.md', 'utf8')).toMatch(new RegExp(`Right \\| ${answers} \\|\\n\\| Wrong \\| 0 \\|`))
})
it('the real loss has the numbers from Stellar, and the replay paid the same to the last digit', () => {
  const report = JSON.parse(readFileSync('evidence/experiments/real-swap/experiment.json', 'utf8')) as ExperimentReport
  expect(report).toMatchObject({ id: AGAIN, scenario: 'real-swap', state: 'as expected' })
  const paid = report.checks.find(c => c.what.includes('to the last digit'))!
  expect([paid.found, paid.proof]).toEqual([String(Number(REAL_LOSS.got) / 1e7), 'settled'])
  const front = CARDS[0]!
  expect(REAL_LOSS.tx).toMatch(new RegExp(`^${front.tx}`))
  expect(front).toMatchObject({ paid: `${money(REAL_LOSS.paid)} EURC`, got: `${money(REAL_LOSS.got)} USDC`, lost: money(REAL_LOSS.lost) })
})
const read = <T>(file: string) => (JSON.parse(readFileSync(file, 'utf8')) as { swaps: T[] }).swaps
type Again = { real: string; lost: boolean; now: { ended: string } }
type Real = Record<'tx' | 'at' | 'from' | 'to' | 'paid' | 'got', string> & { loss?: string; written?: { at: string } }
/** Both files are about the same thirty swaps, which other people made. */
const again = read<Again>('evidence/swaps/thirty.json')
const euros = read<Real>('datasets/dollars-to-euros.json')
const { week } = JSON.parse(readFileSync('evidence/swaps/two-prices.json', 'utf8')) as { week: (string | number)[][] }
const lostIn = (tx: string) => Number(week.find(row => row[0] === tx)![5])
it('every card in the hand is a real loss, as it was and as it ended when we ran it again', () => {
  const swaps = [...read<Real>('datasets/thirty-swaps.json'), ...euros]
  const all = [...again, ...read<Again>('evidence/swaps/dollars-to-euros.json')]
  for (const card of CARDS) {
    const real = swaps.find(s => s.tx.startsWith(card.tx))!
    const now = all.find(s => s.real.startsWith(card.tx))!
    expect(now.lost).toBe(true)
    expect(card).toEqual({
      tx: card.tx,
      day: `${Number(real.at.slice(8, 10))} Dec`,
      paid: `${money(real.paid)} ${real.from}`,
      got: `${money(real.got)} ${real.to}`,
      lost: money(real.loss ?? lostIn(real.tx)),
      stopped: now.now.ended === 'cancelled',
    })
  }
})
it('the thirty swaps ended as the front page says, and it shows one that we missed', () => {
  const lost = again.filter(s => s.lost)
  const stopped = lost.filter(s => s.now.ended === 'cancelled')
  const dollars = (some: typeof again) => `$${money(some.reduce((all, s) => all + lostIn(s.real), 0))}`
  expect(THIRTY).toEqual({
    stopped: stopped.length,
    missed: lost.length - stopped.length,
    fair: again.filter(s => !s.lost && s.now.ended === 'paid').length,
    saved: dollars(stopped),
    of: dollars(lost),
  })
  expect(again).toHaveLength(THIRTY.stopped + THIRTY.missed + THIRTY.fair)
  expect(CARDS.some(c => !c.stopped)).toBe(true)
})
it('our price was on Stellar as long before the loss as the front page says', () => {
  const loss = euros.find(s => s.written)!
  const seconds = (Date.parse(loss.at) - Date.parse(loss.written!.at)) / 1_000
  for (const page of ['pages/Home.tsx', 'parts/Euros.tsx'])
    expect(readFileSync(`apps/web/src/${page}`, 'utf8')).toContain(`Our price came ${seconds} seconds before the loss`)
  expect(BEFORE.map(b => b.at)).toEqual([loss.written!.at, loss.at].map(at => at.slice(11, 19)))
  expect(BEFORE[1]!.what).toContain(`loses $${money(loss.loss!)} at Soroswap`)
})
it('the example receipt is a Full Orbit that came home', () => {
  expect(existsSync(`evidence/orbits/${ORBIT}/manifest.json`)).toBe(true)
  const orbit = JSON.parse(readFileSync(`evidence/orbits/${ORBIT}/orbit.json`, 'utf8')) as { state: string; counts: object }
  expect(orbit).toMatchObject({ state: 'COMPLETED', counts: { eligible: 12, attempted: 12, completed: 12 } })
})

it('ties the recorded test to its two payments and its link on the first screen', () => {
  const {
    rounds: [r],
  } = JSON.parse(readFileSync('evidence/exam/pool-c.json', 'utf8'))
  expect(r).toMatchObject({
    id: EXAMPLE,
    ours: true,
    state: 'over',
    cards: null,
    mark: 'found',
    played: { short: 2500 },
    payment: { leg: 'C', arrives: '994029833', direct: { got: '745507613' }, guarded: { got: null, code: 16 } },
  })
  expect(r.looks.filter((l: { alarm: boolean }) => l.alarm).map((l: { id: string }) => l.id)).toEqual(['counted'])
  expect(readFileSync('exam.mjs', 'utf8')).toContain(EXAMPLE)
})
