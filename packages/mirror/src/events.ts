import type { ChainEvent, Provider, ReadOnlyNetwork } from './network.ts'

/** Read again on every visit, in case the last one missed something. Saving an event twice changes nothing. */
const OVERLAP = 5
const FIRST_LOOK_BACK = 720

export type Batch = { events: ChainEvent[]; nextLedger: number; gap: { from: number; to: number } | null }

/** Every event from the contracts we follow since last time. A stretch we can no longer get is reported, never hidden. */
export async function follow(network: ReadOnlyNetwork, provider: Provider, nextLedger: number | null): Promise<Batch> {
  const { watch } = network
  const wanted = nextLedger === null ? provider.ledger - FIRST_LOOK_BACK : nextLedger - OVERLAP
  const start = Math.max(wanted, provider.oldest)
  const gap = nextLedger !== null && nextLedger < provider.oldest ? { from: nextLedger, to: provider.oldest - 1 } : null
  const filters = [{ type: 'contract', contractIds: watch.follow.map(name => watch.contracts[name].id) }]
  const events: ChainEvent[] = []
  let page: object = { startLedger: start, filters, pagination: { limit: 200 } }
  let reached = start
  for (let pages = 0; pages < 50; pages++) {
    const answer = await network.ask(provider.url, 'getEvents', page)
    events.push(...answer.events)
    // A cursor starts with the ledger it has got to, in its top 32 bits.
    reached = Number(BigInt(answer.cursor.split('-')[0]!) >> 32n)
    if (reached >= answer.latestLedger) break
    page = { filters, pagination: { limit: 200, cursor: answer.cursor } }
  }
  // Only what we finished reading counts as read. The last ledger may still have been filling up.
  return { events, nextLedger: Math.max(reached, start), gap }
}
