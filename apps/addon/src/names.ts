/** The add-on's two halves share a page, but not their programs. They talk through events with plain text in them. */
export const ASK = 'halley:ask'
export const PRICE = 'halley:price'
export const SAID = 'halley:said'
/** Tells Halley's own page that the add-on is there. */
export const HERE = 'halley'

/** What the add-on remembers, on this computer only. */
export type Kept = { off?: boolean; checked?: number; raised?: number }
