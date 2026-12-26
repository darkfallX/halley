import { BPS } from '@orbit/domain'
import type { EmptiedPool, KindReplay } from '@orbit/sdk'
import type { Dataset } from './facts.ts'
import { Playback } from './replay.ts'
import { type World, homeFrom, ranDry } from './rules.ts'
import { EMPTIED } from './stable.ts'

/** Our live watch looks once a minute, and says stop after two bad looks in a row. */
const EVERY = 60
const IN_A_ROW = 2

/** What happened to a whole kind of pools. Null for a record that is not about one. */
export async function kindOf(data: Dataset, delay: number): Promise<KindReplay | null> {
  const [first, second] = data.losses
  if (!first?.emptied || !second) return null
  const player = new Playback(data)
  const emptied: EmptiedPool[] = []
  for (const l of data.losses) {
    const { amount, ...pool } = l.emptied!
    const asked = EMPTIED.find(p => p.id === pool.pool)!
    const before = player.seek(l.at - 1)
    const held = before.stables.get(pool.pool)!.books[asked.way[1]]!
    const backBefore = await back(before, asked)
    emptied.push({ ...pool, at: l.at, held, left: amount, back: { before: backBefore, after: await back(player.seek(l.at), asked) } })
  }
  const at = first.at + delay
  // The last of those looks starts by then. How long it takes is not in here.
  const byOurs = at - 1 + EVERY * IN_A_ROW
  const switched = data.facts.filter(f => f.kind === 'stable' && f.off)
  const six = new Set(emptied.map(e => e.pool))
  const wrong = new Set<string>()
  const quiet = new Playback(data)
  for (let w: World | null; (w = quiet.step()) && w.now < switched[0]!.at; ) for (const d of ranDry(w)) if (!six.has(d.id)) wrong.add(d.id)
  const end = player.seek(switched[0]!.at - 1)
  const never = [...end.stables].flatMap(([id, p]) => {
    const missing = p?.coins.filter((_, i) => !end.paid.has(`${id} ${i}`)).length ?? 0
    return missing ? [{ all: missing === p!.coins.length }] : []
  })
  return {
    emptied,
    known: { at, byOurs, beforeSecond: second.at - at, byOursBeforeSecond: second.at - byOurs },
    others: {
      pools: end.stables.size - six.size,
      falseAlarms: wrong.size,
      emptyAllAlong: never.length,
      quietByStart: never.filter(n => !n.all).length,
    },
    off: { from: switched[0]!.at, to: switched.at(-1)!.at, pools: new Set(switched.map(f => f.kind === 'stable' && f.pool)).size },
  }
}

async function back(world: World, asked: (typeof EMPTIED)[number]) {
  const { stops } = await homeFrom(world, asked)
  const pool = world.stables.get(asked.id)!
  const [from, to] = asked.way.map(i => 10n ** BigInt(pool.decimals[i]!)) as [bigint, bigint]
  return Number((BigInt(stops[0]!.received ?? '0') * from * BPS) / (asked.dollar * to))
}
