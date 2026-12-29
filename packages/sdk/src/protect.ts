import { CannotRead, type KnownSwaps, type SwapInside, raiseMinimum, swapInside } from './minimum.ts'
import { type PriceNow, worthBy } from './swaps.ts'

export type Protected = {
  /** `raised`: sign the new one. `fair already`: sign what you have. `cannot tell`: we changed nothing, and it says why. */
  answer: 'raised' | 'fair already' | 'cannot tell'
  why: string
  /** The payment to sign. The very same text when nothing was changed. */
  transaction: string
  /** What the payment swaps, with the least that it had. Null when we could not read it. */
  swap: SwapInside | null
  /** The least that it takes now, in whole base units with 7 decimals. */
  minimum: string | null
  /** What the money is worth at that price. */
  fair: string | null
  price: PriceNow | null
}

/** The same payment, with a least that a fair price would reach. `maxLoss` is in percent. */
export function protectedBy(price: PriceNow | null, transaction: string, maxLoss = 0.5, now = Date.now(), known?: KnownSwaps): Protected {
  if (!(maxLoss >= 0 && maxLoss <= 3)) throw new RangeError('the most to lose is a number from 0 to 3 percent')
  let swap: SwapInside | null = null
  const cannot = (why: string): Protected => ({ answer: 'cannot tell', why, transaction, swap, minimum: null, fair: null, price: null })
  try {
    swap = swapInside(transaction, known)
    if (!price) return cannot('There is no fresh price right now.')
    if (Date.parse(price.validUntil) < now) return cannot('Our price is too old.')
    const fair = worthBy(price.note, swap, price.stellar)
    if (!fair) return cannot('The price sources do not agree right now.')
    const least = (fair * BigInt(10_000 - Math.round(maxLoss * 100))) / 10_000n
    const found = { swap, fair: `${fair}`, price }
    if (least <= BigInt(swap.minimum))
      return { ...found, answer: 'fair already', why: 'It already asks for a fair amount.', transaction, minimum: swap.minimum }
    return {
      ...found,
      answer: 'raised',
      why: 'If less would arrive, Stellar cancels the swap and the money stays.',
      transaction: raiseMinimum(transaction, least, known),
      minimum: `${least}`,
    }
  } catch (error) {
    if (error instanceof CannotRead) return cannot(`We changed nothing, because ${error.message}.`)
    throw error
  }
}
