import { Keypair } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { type Chain, Refused } from '@orbit/stellar'
import { blame } from '../src/lap.ts'
import type { Manifest } from '../src/manifest.ts'
import { FeedKeeper } from '../src/upkeep.ts'

afterEach(() => void vi.useRealTimers())
/** Setting a price takes effect at once, but the answer takes `delay` to come back. */
function keeper(delay: number) {
  vi.useFakeTimers()
  let sent = 0
  const chain = { send: () => (sent++, new Promise(done => setTimeout(done, delay))) } as unknown as Chain
  const feed = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'
  return { feeds: new FeedKeeper(chain, { feeds: [feed] } as unknown as Manifest, [Keypair.random()]), sent: () => sent }
}
const fresh = async (feeds: FeedKeeper) => {
  const done = feeds.fresh()
  await vi.runAllTimersAsync()
  await done
}

it('shares one refresh while the price is young', async () => {
  const { feeds, sent } = keeper(1_000)
  await Promise.all([fresh(feeds), fresh(feeds)])
  await fresh(feeds)
  expect(sent()).toBe(1)
})

it('counts the age of a price from when it was set, not from when we heard about it', async () => {
  const { feeds, sent } = keeper(30_000)
  await fresh(feeds)
  await fresh(feeds)
  expect(sent()).toBe(2)
})

it('blames the route only for what the route did', () => {
  expect(blame(new Refused('x', 14))).toEqual({ fault: 'route', code: 14, reason: 'it would lose too much' })
  expect(blame(new Refused('x', 11)).fault).toBe('route')
  // Old prices are our own doing, and so is a broken connection.
  expect(blame(new Refused('x', 12))).toEqual({ fault: 'ours', code: 12, reason: 'not enough fresh prices' })
  expect(blame(new Error('connection lost'))).toEqual({ fault: 'ours', code: null, reason: 'connection lost' })
})
