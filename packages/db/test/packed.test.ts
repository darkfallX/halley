import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { type Kept, pack, unpack } from '../src/packed.ts'

const ORBITS = ['42498130-6053-4070-ac0b-f1ac444034f9', '84cb8513-02fb-4ffa-9d6f-6151034ec746'].map(id => `evidence/orbits/${id}`)
const partsOf = (orbit: string) => readdirSync(orbit, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? e.name : []))
/** A signed receipt that was really saved, just as the database gets it. */
function saved(folder: string): Kept {
  const names = readdirSync(folder, { withFileTypes: true }).flatMap(e => (e.isFile() ? e.name : []))
  const bundle = Object.fromEntries(names.map(name => [name, readFileSync(join(folder, name), 'utf8')]))
  const report = names.find(name => ['report.json', 'journey.json', 'experiment.json', 'orbit.json'].includes(name))!
  return { report: JSON.parse(bundle[report]!), bundle, steps: [{ name: 'out', state: 'RECONCILED' }] }
}

it('keeps a report that is not one of the signed files, and no report at all', () => {
  const kept = saved(join(ORBITS[0]!, 'lap'))
  for (const report of [{ ...kept.report, state: 'something else' }, null])
    expect(unpack(pack({ ...kept, report }, null), null)).toEqual({ ...kept, report })
})

it('gives every part of a real Full Orbit back exactly, and packs it far smaller like the one before', () => {
  let [alone, like] = [0, 0]
  for (const part of partsOf(ORBITS[0]!)) {
    const [before, now] = ORBITS.map(orbit => saved(join(orbit, part))) as [Kept, Kept]
    const first = pack(before, null)
    const packed = pack(now, first)
    expect(unpack(first, null), part).toEqual(before)
    expect(unpack(packed, first), part).toEqual(now)
    alone += pack(now, null).length
    like += packed.length
  }
  expect(like).toBeLessThan(alone / 2)
})
