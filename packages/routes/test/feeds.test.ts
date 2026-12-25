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
const fresh = async (feeds: FeedKeeper, anyway = false) => {
  const done = feeds.fresh(anyway)
  await vi.runAllTimersAsync()
  await done
}

it('shares one refresh while the price is young', async () => {
  const { feeds, sent } = keeper(1_000)
  await Promise.all([fresh(feeds), fresh(feeds)])
  await fresh(feeds)
  expect(sent()).toBe(1)
  // Once our guard has called it too old, it is set again however young we think it is.
  await fresh(feeds, true)
  expect(sent()).toBe(2)
})

it('counts the age of a price from when it was set, not from when we heard about it', async () => {
  const { feeds, sent } = keeper(30_000)
  await fresh(feeds)
  await fresh(feeds)
  expect(sent()).toBe(2)
})

it('blames the route only for what the route did', () => {
  const at = { guard: 'GUARD', venue: 'POOL' }
  expect(blame(new Refused('x', 14, 'GUARD'), at)).toEqual({ fault: 'route', code: 14, reason: 'it would lose too much' })
  // Not every server says which contract it was. Then it is taken to be our guard, which we asked.
  expect(blame(new Refused('x', 11), at).fault).toBe('route')
  // Old prices, an order that came too late and a broken connection are our own doing.
  expect(blame(new Refused('x', 12, 'GUARD'), at)).toMatchObject({ fault: 'ours', code: 12, reason: expect.stringContaining('too old') })
  expect(blame(new Refused('x', 1, 'GUARD'), at)).toMatchObject({ fault: 'ours', reason: expect.stringContaining('too late') })
  expect(blame(new Error('connection lost'), at)).toEqual({ fault: 'ours', code: null, reason: 'connection lost' })
})

it("never reads one contract's number with the words of another", () => {
  const at = { guard: 'GUARD', venue: 'POOL' }
  // For a coin, 10 means that there is too little of it. For our guard it means that nobody approved the place.
  expect(blame(new Refused('refused with code 10', 10, 'COIN'), at)).toEqual({ fault: 'ours', code: 10, reason: 'refused with code 10' })
  expect(blame(new Refused('refused with code 12', 12, 'POOL'), at)).toEqual({ fault: 'route', code: 12, reason: 'refused with code 12' })
})
