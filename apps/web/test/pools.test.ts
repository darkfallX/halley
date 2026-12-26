import { kindOf, load } from '@orbit/history'
import { describe, expect, it } from 'vitest'
import { alarmsOf, amountOf, centsOf, goneBy, pairOf } from '../src/lib/pools.ts'

const kind = (await kindOf((await load('december')).data, 5))!
const at = (time: string) => Date.parse(`2026-12-06T${time}Z`) / 1_000

const plain = (text: string) => text.replaceAll('\u00a0', ' ')

describe('the pools of 6 December, in words', () => {
  const gone = (when: string) => plain(goneBy(kind, at(when)))
  it('adds up what had left them, each coin on its own', () => {
    expect(gone('12:42:19')).toBe('No pool has been emptied yet.')
    expect(gone('12:42:20')).toBe('1 of 6 pools emptied so far. Gone: 25,388 USDC.')
    expect(gone('12:47:15')).toBe('3 of 6 pools emptied so far. Gone: 49,934 USDC, 25,917 USDT0.')
    expect(gone('13:30:00')).toBe('6 of 6 pools emptied so far. Gone: 49,934 USDC, 25,917 USDT0, 0.3052 BTC, 246.18 SOL, 10.04 ETH.')
  })
  it('does not hide what the hour cannot say about false alarms', () => {
    expect(alarmsOf(kind.others)).toBe(
      'None of those 45 pools ran out of a coin in this hour. But 7 had none or almost none of some coin before our record begins, and we did not count them. A watch that had been running longer could have raised a false alarm for 2 of them.',
    )
    expect(alarmsOf({ pools: 45, falseAlarms: 2, emptyAllAlong: 0, quietByStart: 0 })).toBe(
      '2 of those 45 pools ran out of a coin in this hour.',
    )
  })
  it('writes amounts and cents so that anybody can read them', () => {
    expect(amountOf({ coin: 'ETH', decimals: 18 }, '10044761136812391151')).toBe('10.04\u00a0ETH')
    expect(pairOf('yBTC/BTC')).toBe('yBTC and BTC')
    expect([centsOf(9_995), centsOf(0)]).toEqual(['99.95 cents', 'nothing'])
  })
})
