import { Keypair, type rpc } from '@stellar/stellar-sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Chain } from '../src/index.ts'

const me = Keypair.random().publicKey()
beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
/** A faucet that always pays, and a server that hears of the account only after this many questions. */
function faucet(after: number) {
  vi.stubGlobal('fetch', async () => new Response('{}'))
  let asked = 0
  const server = {
    getLedgerEntries: async () => ({
      latestLedger: 20,
      entries: asked++ < after ? [] : [{ val: { type: 'account', value: { seqNum: 7n } } }],
    }),
    getLatestLedger: async () => ({ sequence: 21 }),
  }
  return new Chain(server as unknown as rpc.Server)
}

it('waits until the servers have heard of a new account', async () => {
  const chain = faucet(6)
  const funded = chain.fund(me)
  await vi.advanceTimersByTimeAsync(20_000)
  await funded
  // From now on, an answer from before the account existed is not good enough.
  expect(chain.seen).toBe(21)
})

it('says so when the account never turns up', async () => {
  const told = expect(faucet(Infinity).fund(me)).rejects.toThrow(`there is no account ${me}`)
  await vi.advanceTimersByTimeAsync(60_000)
  await told
})
