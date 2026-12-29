import { readFile } from 'node:fs/promises'
import type { Chain } from '@orbit/stellar'

/** Our adapter for one Aquarius pool. It has no owner, so every copy uses the same one. */
export const AQUARIUS = 'config/testnet/aquarius.json'
/** Aquarius's own list of pools, from docs.aqua.network. It says which ones are theirs. */
export const AQUARIUS_ROUTER = 'CBCFTQSPDBAIZ6R6PJQKSQWKNKWH2QIV3I4J72SHWBIK3ADRRAM5A6GD'
export type Shared = { contract: string; code: string; pool: string }

/** Null when Stellar has wiped its test network since, and the adapter with it. */
export async function findAquarius(chain: Chain): Promise<Shared | null> {
  const found = JSON.parse(await readFile(AQUARIUS, 'utf8')) as Shared
  return (await chain.code(found.contract)) === found.code ? found : null
}
