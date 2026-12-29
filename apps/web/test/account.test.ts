import { REAL_LOSS } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { pasted } from '../src/lib/account.ts'

const rest = 'A'.repeat(55)
it('takes an account or a transaction, also out of a link', () => {
  expect(pasted(` G${rest} `)).toEqual({ kind: 'good', who: `G${rest}` })
  expect(pasted(REAL_LOSS.tx)).toEqual({ kind: 'good', who: REAL_LOSS.tx })
  expect(pasted(`https://stellar.expert/explorer/public/account/G${rest}?x=1`)).toEqual({ kind: 'good', who: `G${rest}` })
})
it('never sends a secret key, however it was pasted', () => {
  for (const text of [`S${rest}`, `my key: S${rest}`, `G${rest} S${rest}`, `s${rest.toLowerCase()}`, `https://x.y/S${rest}`])
    expect(pasted(text), text).toEqual({ kind: 'secret' })
})
it('says what else it was', () => {
  expect(pasted(`C${rest}`)).toEqual({ kind: 'contract' })
  for (const text of ['', 'hello', `G${rest}A`, `G${rest.slice(1)}`]) expect(pasted(text)).toEqual({ kind: 'unknown' })
})
