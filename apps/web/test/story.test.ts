import { readFileSync } from 'node:fs'
import { formatUnits } from '@orbit/domain'
import type { OrbitReport } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { homeAs } from '../src/lib/playback.ts'
import { ORBIT_ID, STORY } from '../src/pages/story.ts'

const orbit = JSON.parse(readFileSync(`evidence/orbits/${ORBIT_ID}/orbit.json`, 'utf8')) as OrbitReport
const scene = (id: string) => STORY.find(s => s.id === id)!

it('every amount on the front page is the one in the signed report', () => {
  const amount = (atoms: string | null) => String(Number(formatUnits(BigInt(atoms!), 7)))
  for (const [id, leg] of [
    ['exchange', 'exchange'],
    ['soroswap', 'choose'],
    ['blend', 'lend'],
  ] as const) {
    const { brought, left } = orbit.legs.find(l => l.id === leg)!
    expect(scene(id).fact).toBe(`${amount(brought)} went in. ${amount(left)} flew on.`)
  }
  expect(scene('arc').fact).toBe(`${amount(orbit.dollar!.started)} went in. ${amount(orbit.dollar!.ended)} came home.`)
})

it('the time and the number of trials are the real ones', () => {
  const minutes = (Date.parse(orbit.endedAt) - Date.parse(orbit.startedAt)) / 60_000
  expect(Math.round(minutes)).toBe(4)
  expect(orbit.legs.filter(l => !l.carries)).toHaveLength(8)
  expect(orbit.counts).toEqual({ eligible: 12, attempted: 12, completed: 12 })
})

it('the February price is what the replay says', async () => {
  const { load, replay } = await import('@orbit/history')
  const lap = (await replay(await load('february'))).rules.find(r => r.id === 'lap')!
  const cheap = lap.stretches.find(s => homeAs(s.why) === '0.0099')!
  expect(scene('february').big).toBe('$0.0099')
  expect(cheap.state).toBe('alarm')
  expect(cheap.to - cheap.from).toBe(79)
}, 60_000)
