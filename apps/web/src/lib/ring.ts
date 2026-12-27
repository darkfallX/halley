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

/** The dot sets off gently and arrives gently. CSS knows this curve as `GLIDE`, and `whenAt` says when it has done so much of the way. */
export const GLIDE = 'cubic-bezier(0.37, 0, 0.63, 1)'
export const whenAt = (done: number) => Math.acos(1 - 2 * Math.min(1, Math.max(0, done))) / Math.PI

/**
 * From `now` to `to` the dot has so many degrees to go, and passes the ends of these parts after so much of the way. A dollar only
 * ever goes forward. With `either`, it takes the shorter way, as when somebody scrolls back through a story.
 */
export function wayTo(now: number, to: number, all: number, either = false) {
  const ahead = (((to - now) % 360) + 360) % 360
  if (either && ahead > 180) return { degrees: ahead - 360, passes: [] }
  const passes: { part: number; after: number }[] = []
  const step = 360 / all
  for (let end = step - GAP; end < now + ahead; end += step)
    if (end >= now) passes.push({ part: Math.round((end + GAP) / step - 1) % all, after: (end - now) / ahead })
  return { degrees: ahead, passes }
}
