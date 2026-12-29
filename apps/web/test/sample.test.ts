import { REAL_LOSS, protectedBy, swapInside } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { SAMPLE } from '../src/lib/sample.ts'

it('offers the real swap of 24 December to try, and belongs to nobody', () => {
  const { place, from, to, paid, minimum } = REAL_LOSS
  expect(swapInside(SAMPLE)).toEqual({ place, from, to, paid, minimum, signed: false })
  // The payer is 32 zeros: right after the kind of envelope and the kind of account.
  expect(atob(SAMPLE).slice(8, 40)).toBe('\0'.repeat(32))
})
it('raises it to what halley would have asked for', () => {
  const price = { note: 'USDC 1.0000000 EURC 1.0672559 XLM ?', tx: '', at: '', validUntil: new Date(Date.now() + 9_000).toISOString() }
  expect(protectedBy(price, SAMPLE)).toMatchObject({ answer: 'raised', minimum: '4075785794' })
})
