import { expect, it } from 'vitest'
import { Refused } from '@orbit/stellar'
import { HttpRequestError, TimeoutError } from 'viem'
import { refusal } from '../src/bridge.ts'
import { guarded } from '../src/liquidity.ts'
import { plainError } from '../src/trip.ts'

const [url, body] = ['https://rpc.testnet.arc.io', { method: 'eth_sendRawTransaction', params: [`0x${'ab'.repeat(400)}`] }]

it("takes our guard's no as a no only when it came in time", async () => {
  const said = (code: number, by = 'GUARD') => guarded('GUARD', Promise.reject(new Refused(`code ${code}`, code, by))).catch(e => e)
  expect(await said(14)).toEqual(new Refused('our guard stopped the trade: it would lose too much', 14, 'GUARD'))
  // Our prices were too old by then. That is about us, so it is no refusal.
  for (const code of [1, 12]) expect([code, (await said(code)) instanceof Refused]).toEqual([code, false])
  // Another contract's number is left as it is.
  expect((await said(12, 'SOROSWAP')).message).toBe('code 12')
  expect(await guarded('GUARD', Promise.resolve('fine'))).toBe('fine')
})

it('never takes silence for a no, and says in a few words who was silent', async () => {
  const lost = new HttpRequestError({ url, body, details: 'fetch failed' })
  const slow = new TimeoutError({ url, body })
  for (const silence of [lost, slow, new TypeError('fetch failed')])
    await expect(refusal(() => Promise.reject(silence))).rejects.toBe(silence)
  expect(plainError(lost)).toBe("Arc's test server gave no usable answer (fetch failed)")
  expect(plainError(slow)).toBe("Arc's test server gave no usable answer (The request timed out.)")
  expect(await refusal(() => Promise.reject(new Refused('the contract refused with code 6908', 6908)))).toContain('6908')
  expect(await refusal(async () => 'yes')).toBeNull()
})
