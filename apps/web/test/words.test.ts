import { existsSync, readFileSync } from 'node:fs'
import type { Operations } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { homeAs } from '../src/lib/playback.ts'
import { EXAMPLE, ORBIT, PROOF, STORY } from '../src/words.ts'

type Fact = (typeof PROOF)[number]
const [day, exam, february, planted] = PROOF as [Fact, Fact, Fact, Fact]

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
it('the planted mistakes are the ones in our own table', () => {
  const [, all, caught] = /Of the other (\d+), our tests noticed (\d+)/.exec(readFileSync('docs/planted-mistakes.md', 'utf8'))!
  expect(planted.number.replaceAll(',', '')).toBe(`${caught} of ${all}`)
})
it('the story breaks one part of the ring, and ends with the dollar at home', () => {
  expect(STORY.map(s => s.broken)).toEqual([null, null, 3, 3, null])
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
