import type { rpc } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { Chain } from '../src/index.ts'

it('does not call a transaction dead when the server no longer remembers that far back', async () => {
  const [hour, now] = [3_600, Math.floor(Date.now() / 1_000)]
  const server = (oldest: number) =>
    ({
      getTransaction: async () => ({ status: 'NOT_FOUND', latestLedgerCloseTime: now, oldestLedgerCloseTime: oldest }),
    }) as unknown as rpc.Server
  const deadline = now - 48 * hour
  await expect(new Chain(server(now - 24 * hour)).settle('ab', deadline)).rejects.toThrow('no longer remembers')
  expect(await new Chain(server(now - 72 * hour)).settle('ab', deadline)).toEqual({ status: 'expired', hash: 'ab' })
})
