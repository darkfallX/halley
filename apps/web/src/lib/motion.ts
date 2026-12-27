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

/** Every number in a text, `done` (0 to 1) of the way up from nothing. The text keeps its shape. */
export const countedTo = (text: string, done: number) =>
  text.replace(/\d[\d,]*(\.\d+)?/g, (number, part: string | undefined) => {
    if (done >= 1) return number
    const value = (Number(number.replaceAll(',', '')) * done).toFixed(part ? part.length - 1 : 0)
    return number.includes(',') ? value.replace(/\B(?=(\d{3})+$)/g, ',') : value
  })
