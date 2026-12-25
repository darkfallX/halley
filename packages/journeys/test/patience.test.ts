import { expect, it, vi } from 'vitest'
import { AppFault } from '../src/fault.ts'
import type { Kit } from '../src/journey.ts'
import { patiently } from '../src/patience.ts'
import { realCoins } from '../src/real.ts'

it('asks again after silence and after an answer it cannot use, and stops at the first good one', async () => {
  const ask = vi.fn<() => Promise<number>>()
  ask.mockRejectedValueOnce(new Error('no connection')).mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValue(3)
  expect(await patiently(ask, { good: prices => prices >= 2, pause: 1 })).toBe(2)
  expect(ask).toHaveBeenCalledTimes(3)
})

it('gives what the last try got once the time is up, good or not', async () => {
  const short = { longest: 20, pause: 5 }
  const silent = vi.fn(() => Promise.reject(new Error('no connection')))
  await expect(patiently(silent, short)).rejects.toThrow('no connection')
  expect(silent.mock.calls.length).toBeGreaterThan(1)
  expect(await patiently(async () => 1, { ...short, good: () => false })).toBe(1)
})

it('looks real coins up again until all of them are there, and never blames a coin for our silence', async () => {
  const listed = { asset_issuer: 'G', accounts: { authorized: 7 }, balances: { authorized: '1' }, flags: {} }
  const page = (records: object[]) => ({ json: { _embedded: { records } } })
  const kit = (answers: (url: string) => object) =>
    ({
      coins: ['A', 'B'].map(code => ({ code, issuer: 'G', kind: 'stablecoin' })),
      real: {
        provider: async () => ({ provider: {} }),
        look: () => ({
          network: { watch: { horizon: '', assets: { USDC: { issuer: 'G' } } } },
          get: async (url: string) => answers(url),
        }),
      },
    }) as unknown as Kit
  const silence = () => {
    throw new Error('no connection')
  }
  let asked = 0
  const oneLate = (url: string) =>
    url.includes('asset_code=B&limit') && ++asked < 3 ? silence() : page(url.includes('/assets?') ? [listed] : [])
  expect((await realCoins(kit(oneLate), 'stablecoin', { pause: 1 })).map(c => c.holders)).toEqual([7, 7])
  expect(asked).toBe(3)

  const never = (url: string) => (url.includes('asset_code=B&limit') ? silence() : oneLate(url))
  const why = await realCoins(kit(never), 'stablecoin', { longest: 10, pause: 1 }).catch((error: unknown) => error)
  expect(why).toEqual(new Error('we could not look up B (no connection)'))
  expect(why).not.toBeInstanceOf(AppFault)
})
