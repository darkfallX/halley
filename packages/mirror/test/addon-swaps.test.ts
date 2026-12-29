import { readFile } from 'node:fs/promises'
import { swapInside } from '@orbit/sdk'
import { Networks, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'

type Swap = { tx: string; ended: string; paid: string; got?: string; minimum: string; envelope: string; result: string }
type Kept = Record<'without' | 'withHalley' | 'leftAlone' | 'fairAlready', Swap> & { worth: string }
const { worth, without, withHalley, leftAlone, fairAlready }: Kept = JSON.parse(await readFile('evidence/swaps/addon.json', 'utf8'))

it('the swaps on the add-on page are the ones on Stellar, with the minimum that they say', () => {
  for (const s of [without, withHalley, leftAlone, fairAlready]) {
    const hash = TransactionBuilder.fromXDR(s.envelope, Networks.TESTNET).hash()
    expect(Buffer.from(hash).toString('hex')).toBe(s.tx)
    expect(swapInside(s.envelope)).toMatchObject({ place: 'Soroswap', paid: s.paid, minimum: s.minimum, signed: true })
    const result = JSON.stringify(xdr.TransactionResult.fromXDR(s.result, 'base64').toJSON())
    expect(result.includes('tx_success') ? 'paid' : 'cancelled').toBe(s.ended)
  }
})
it('the add-on asked for a fair amount, and the pool paid far less', () => {
  expect([without, withHalley, leftAlone, fairAlready].map(s => s.ended)).toEqual(['paid', 'cancelled', 'paid', 'paid'])
  expect(Number(withHalley.minimum) / Number(worth)).toBeCloseTo(0.995, 5)
  expect(Number(without.got)).toBeLessThan(Number(withHalley.minimum) / 3)
})
