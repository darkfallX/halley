import { expect, it } from 'vitest'
import { Refused } from '@orbit/stellar'
import { guarded } from '../src/liquidity.ts'

it("takes our guard's no as a no only when it came in time", async () => {
  const said = (code: number, by = 'GUARD') => guarded('GUARD', Promise.reject(new Refused(`code ${code}`, code, by))).catch(e => e)
  expect(await said(14)).toEqual(new Refused('our guard stopped the trade: it would lose too much', 14, 'GUARD'))
  // Our prices were too old by then. That is about us, so it is no refusal.
  for (const code of [1, 12]) expect([code, (await said(code)) instanceof Refused]).toEqual([code, false])
  // Another contract's number is left as it is.
  expect((await said(12, 'SOROSWAP')).message).toBe('code 12')
  expect(await guarded('GUARD', Promise.resolve('fine'))).toBe('fine')
})
