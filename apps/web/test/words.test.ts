import { existsSync, readFileSync } from 'node:fs'
import type { Operations } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { homeAs } from '../src/lib/playback.ts'
import { ORBIT, PROOF } from '../src/words.ts'

const [day, february, cut] = PROOF as [(typeof PROOF)[0], (typeof PROOF)[0], (typeof PROOF)[0]]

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
it('the dollar that we cut short is the one in our own records', () => {
  const hash = cut.to.split('/').at(-1)!
  expect(hash).toMatch(/^0x[0-9a-f]{64}$/)
  expect(readFileSync('docs/evidence-register.md', 'utf8')).toContain(hash)
})
it('the example receipt is a Full Orbit that came home', () => {
  expect(existsSync(`evidence/orbits/${ORBIT}/manifest.json`)).toBe(true)
  const orbit = JSON.parse(readFileSync(`evidence/orbits/${ORBIT}/orbit.json`, 'utf8')) as { state: string; counts: object }
  expect(orbit).toMatchObject({ state: 'COMPLETED', counts: { eligible: 12, attempted: 12, completed: 12 } })
})
