import { existsSync, readFileSync } from 'node:fs'
import { type ExperimentReport, type Operations, REAL_LOSS } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { homeAs } from '../src/lib/playback.ts'
import { AGAIN, EXAMPLE, ORBIT, PLAINLY, PROOF, STORY } from '../src/words.ts'

type Fact = (typeof PROOF)[number]
const [thirty, day, exam, february] = PROOF as [Fact, Fact, Fact, Fact]

it('the day on the front page is the one that we kept', () => {
  const run = JSON.parse(readFileSync('evidence/runs/public-2026-12-26.json', 'utf8')) as Operations & { hours: number }
  expect(day.number).toBe(`${run.laps.dueAndHome} of ${run.laps.due}`)
  expect(run.hours).toBeGreaterThanOrEqual(24)
})
it('the February price is what the replay says', async () => {
  const { load, replay } = await import('@orbit/history')
  const lap = (await replay(await load('february'))).rules.find(r => r.id === 'lap')!
  const cheap = lap.stretches.find(s => homeAs(s.why) === '0.0099')!
  expect(february.number).toBe('$0.0099')
  expect(cheap.state).toBe('alarm')
  expect(february.means).toContain(`${cheap.to - cheap.from} seconds in February`)
  expect(february.means).toContain('replay')
}, 60_000)
it('the exam is the one that was sealed beforehand, and every answer in it counts', () => {
  const { rounds } = JSON.parse(readFileSync('evidence/exam/announced-65.json', 'utf8')) as { rounds: { answer?: object }[] }
  const answers = rounds.filter(r => r.answer).length
  expect(exam.number).toBe(`${answers} of ${rounds.length}`)
  expect(rounds.length - answers).toBe(9)
  expect(exam.means).toContain('Nine never finished')
  expect(readFileSync('evidence/exam/README.md', 'utf8')).toMatch(new RegExp(`Right \\| ${answers} \\|\\n\\| Wrong \\| 0 \\|`))
})
it('the story of the real loss has the numbers from Stellar, and the replay paid the same to the last digit', () => {
  const report = JSON.parse(readFileSync('evidence/experiments/real-swap/experiment.json', 'utf8')) as ExperimentReport
  expect(report).toMatchObject({ id: AGAIN, scenario: 'real-swap', state: 'as expected' })
  const paid = report.checks.find(c => c.what.includes('to the last digit'))!
  expect([paid.found, paid.proof]).toEqual([String(Number(REAL_LOSS.got) / 1e7), 'settled'])
  const money = (atoms: string) => (Number(atoms) / 1e7).toFixed(2)
  const told = [PLAINLY, ...STORY.flatMap(s => [s.title, s.inside])].join(' ')
  for (const atoms of [REAL_LOSS.paid, REAL_LOSS.got, REAL_LOSS.fair, REAL_LOSS.lost]) expect(told).toContain(money(atoms))
})
it('the losses on the front page are those that Stellar cancelled when we ran them again', () => {
  const { swaps } = JSON.parse(readFileSync('evidence/swaps/thirty.json', 'utf8')) as {
    swaps: { real: string; lost: boolean; now: { ended: string } }[]
  }
  const { week } = JSON.parse(readFileSync('evidence/swaps/two-prices.json', 'utf8')) as { week: (string | number)[][] }
  const dollars = (some: typeof swaps) =>
    `$${(some.reduce((all, s) => all + Number(week.find(row => row[0] === s.real)![5]), 0) / 1e7).toFixed(2)}`
  const lost = swaps.filter(s => s.lost)
  expect(thirty.number).toBe(dollars(lost.filter(s => s.now.ended === 'cancelled')))
  expect(thirty.means).toContain(`of the ${dollars(lost)} that`)
  expect(swaps.filter(s => !s.lost && s.now.ended === 'paid')).toHaveLength(15)
})
it('the story breaks one part of the ring, and ends with the dollar at home', () => {
  expect(STORY.map(s => s.broken)).toEqual([null, 3, 3, null])
  expect(STORY.at(-1)!.at).toBe(5)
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
