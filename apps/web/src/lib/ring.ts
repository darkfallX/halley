/** The five parts of the ring, in the order in which the dollar meets them. */
export const PARTS = ['Prices', 'Pool A', 'The euro', 'Pool C', 'The dollar'] as const

/** Which part of the ring a place is on, from its name in an answer ("Price 2") or in a card ("price-2-lies"). Null blames none. */
export function partOf(place: string | null | undefined): number | null {
  const said = place?.toLowerCase().replaceAll('-', ' ') ?? ''
  const at = ['price', 'pool a', 'euro', 'pool c', 'dollar'].findIndex(name => said.startsWith(name))
  return at < 0 ? null : at
}

/** Degrees between two parts, where the dot has room to be seen. */
const GAP = 5
/** The dashes that draw part `nth` of `all`, whole or split in two. The ring is 360 long. */
export function dashes(nth: number, all: number, split = false) {
  const step = 360 / all
  const drawn = split ? [step / 3, (step * 22) / 72, (step * 21) / 72] : [step - GAP]
  return { dash: [...drawn, 360 - drawn.reduce((a, b) => a + b, 0)].join(' '), offset: -(nth * step + GAP / 2) }
}
/** Where the dot stops, in degrees: at the edge of the crack. */
export const crackAt = (nth: number, all: number) => ((nth + 26 / 72) * 360) / all

/** The dot only ever goes forward. From `now` to `to` it has so many degrees to go, and passes these parts after so much of the way. */
export function wayTo(now: number, to: number, all: number) {
  const degrees = (((to - now) % 360) + 360) % 360
  const passes: { part: number; after: number }[] = []
  const step = 360 / all
  for (let end = step - GAP; end < now + degrees; end += step)
    if (end >= now) passes.push({ part: Math.round((end + GAP) / step - 1) % all, after: (end - now) / degrees })
  return { degrees, passes }
}
