import { flushSync } from 'react-dom'

/** Some people get dizzy, and ask their computer for less motion. They get none. */
export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Lets the browser glide from the page as it is to the page as `change` leaves it. An old browser simply changes it. */
export function glide(change: () => void): ViewTransition | null {
  if (!document.startViewTransition || document.hidden || isCalm()) {
    change()
    return null
  }
  const moving = document.startViewTransition(() => flushSync(change))
  // Another one may take its place before it is over. That is no fault.
  moving.ready.catch(() => {})
  moving.finished.catch(() => {})
  return moving
}

export const pathOf = (e: Element, root: Element): number[] =>
  e === root ? [] : [...pathOf(e.parentElement!, root), [...e.parentElement!.children].indexOf(e)]

/** Where to find the same part once the program has drawn the page again. */
export const partAt = (path: number[], root: Element) => path.reduce<Element | undefined>((at, nth) => at?.children[nth], root)

/**
 * The page is there before its program is, and its words are still gliding in. This notes what moves in it, and lets the same page,
 * once the program has drawn it again, move on from there. So nobody has to wait for the words, and nothing jumps.
 */
export function keepMoving(old: Element | null): (drawn: Element) => void {
  const moving = document.getAnimations().flatMap(a => {
    const effect = a.effect as KeyframeEffect | null
    const e = effect?.target
    if (!old || !e || !old.contains(e) || a.timeline !== document.timeline) return []
    const { animationName: name } = a as CSSAnimation
    return [{ path: pathOf(e, old), name, at: a.currentTime, frames: effect.getKeyframes(), timing: effect.getTiming() }]
  })
  return drawn => {
    for (const { path, name, at, frames, timing } of moving) {
      const e = partAt(path, drawn)
      const same = e?.getAnimations().find(a => (a as CSSAnimation).animationName === name)
      // What turns for ever is started by the page itself.
      const on = same ?? (timing.iterations === Infinity ? null : e?.animate(frames, timing))
      if (on) on.currentTime = at
    }
  }
}

/** Every number in a text, `done` (0 to 1) of the way up from nothing. The text keeps its shape. */
export const countedTo = (text: string, done: number) =>
  text.replace(/\d[\d,]*(\.\d+)?/g, (number, part: string | undefined) => {
    if (done >= 1) return number
    const value = (Number(number.replaceAll(',', '')) * done).toFixed(part ? part.length - 1 : 0)
    return number.includes(',') ? value.replace(/\B(?=(\d{3})+$)/g, ',') : value
  })
