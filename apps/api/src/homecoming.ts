import type { KeyObject } from 'node:crypto'
import type { Keypair } from '@stellar/stellar-sdk'
import type { Store } from '@orbit/db'
import { type FeedKeeper, type Manifest, bringHome, sealLap } from '@orbit/routes'
import type { Chain } from '@orbit/stellar'

type Options = {
  store: Store
  chain: Chain
  manifest: Manifest
  feeds: FeedKeeper
  keys: { admin: Keypair; evidence: KeyObject }
  stopping: () => boolean
}

/**
 * Brings home every dollar of the last day that a stop left away, one after the other. One that cannot come home yet does not keep
 * the others waiting, and is tried again the next time.
 */
export async function bringAllHome(o: Options, bring = bringHome): Promise<void> {
  const { store, chain, manifest, feeds, keys } = o
  for (const id of await store.strandedLaps()) {
    if (o.stopping()) return
    try {
      const { home, why, report } = await bring({ chain, store, manifest, feeds, master: keys.admin, id })
      // Other contracts hear nothing about it. That we stopped says nothing about the route.
      if (report) await store.saveResult(id, report, sealLap(manifest, report, await store.events(id), keys.evidence))
      console.log(home ? `lap ${id}: ${why}` : `lap ${id}: its dollar is still away, because ${why}`)
    } catch (error) {
      console.error(`lap ${id}: its dollar is still away:`, (error as Error).message)
    }
  }
}
