/** The add-on's two halves share a page, but not their programs. They talk through events with plain text in them. */
export const ASK = 'halley:ask'
export const PRICE = 'halley:price'
export const SAID = 'halley:said'
export const QUESTION = 'halley:question'
export const CHOICE = 'halley:choice'
/** Tells Halley's own page that the add-on is there. */
export const HERE = 'halley'

/** What the add-on remembers, on this computer only. */
export type Kept = {
  off?: boolean
  checked?: number
  raised?: number
  /** The next swap before this time stays as the site wrote it. */
  leaveUntil?: number
}
