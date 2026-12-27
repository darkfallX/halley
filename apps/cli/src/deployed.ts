import type { Manifest } from '@orbit/routes'

/** The public service has its own addresses. Both installations use the same notary. */
export function deployed(original: Manifest, live: Manifest, notary: string) {
  const list = (m: Manifest, copy: string) => {
    if (!m.connected) throw new Error(`Missing the venue and agent limit for the ${copy} deployment`)
    const entry = (id: string, name: string) => ({ id, name, copy })
    return [
      ...Object.values(m.pools).map(id => entry(id, 'lab-pool')),
      ...m.feeds.map(id => entry(id, 'lab-feed')),
      entry(m.policy, 'orbit-policy'),
      entry(m.guard, 'orbit-guard'),
      entry(m.registry, 'orbit-registry'),
      entry(m.treasury, 'orbit-consumer'),
      entry(m.connected.venue, 'soroswap-venue'),
      entry(m.connected.agentLimit, 'agent-limit'),
    ]
  }
  return [...list(original, 'original'), ...list(live, 'public'), { id: notary, name: 'receipt-notary', copy: 'shared' }]
}
