import type { KeyObject } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename } from 'node:fs/promises'
import { type Bundle, verifyBundle } from '@orbit/evidence'
import { publicKeyOf } from '@orbit/keys'
import type { Manifest } from '@orbit/routes'
import type { Chain } from '@orbit/stellar'

export { STEPS, setUp } from './setup.ts'
export { allowAquarius } from './aquarius.ts'

/** The addresses that Halley itself uses. */
export const ORIGINAL = 'config/testnet/manifest.json'
/** The addresses of the copy behind our public link. It made its own, and signs with its own key. */
export const PUBLIC = 'config/testnet/public.json'
/** The notary for receipts. It has no owner, so every copy uses the same one. */
export const NOTARY = 'config/testnet/notary.json'
/** The addresses of a copy that somebody else runs. Our keys are not in the code, so every copy makes its own test pools. */
export const OWN = '.data/lab.json'

/** Null when Stellar has wiped its test network since, and the notary with it. */
export async function findNotary(chain: Chain): Promise<string | null> {
  const { contract, code } = JSON.parse(await readFile(NOTARY, 'utf8')) as { contract: string; code: string }
  return (await chain.code(contract)) === code ? contract : null
}

const read = async (file: string): Promise<Manifest> => JSON.parse(await readFile(file, 'utf8'))
const own = (file = OWN) =>
  read(file).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  })

export const readManifest = async () => (await own()) ?? (await read(ORIGINAL))
/** True if these addresses were made with these keys, so that we can really use them. */
export const isOurs = (m: Manifest, keys: { evidence: KeyObject }) => m.evidenceKey === publicKeyOf(keys.evidence)

/**
 * Stellar wipes its test network a few times a year, and starts counting ledgers from the beginning. So if the newest
 * one is far behind a payment of ours that has settled, everything we made there is gone.
 */
export const wasWiped = async (chain: Chain, lastSettled: number | null) =>
  lastSettled !== null && (await chain.ledger()) < lastSettled - 1_000

/** Puts everything about the old network aside, so that a new start can be made. Nothing is deleted, and the keys stay in use. */
export async function setAside(folder = '.data'): Promise<string[]> {
  const when = new Date().toISOString().slice(0, 19).replaceAll(':', '-')
  const moved: string[] = []
  for (const name of ['db', 'db.left.jsonl', 'lab.json', 'deploy-progress.json']) {
    if (!existsSync(`${folder}/${name}`)) continue
    await rename(`${folder}/${name}`, `${folder}/${name}.wiped-${when}`)
    moved.push(name)
  }
  return moved
}

/** Whose receipt is this? This copy's, the public link's or the original's. Anything else is checked against the original, and fails. */
export async function signerOf(files: Bundle, ownFile?: string): Promise<Manifest> {
  const [original, mine] = [await read(ORIGINAL), await own(ownFile)]
  const top = Object.fromEntries(Object.entries(files).filter(([name]) => !name.includes('/')))
  const signed = (m: Manifest | null) => m && verifyBundle(top, m.evidenceKey).signer === 'verified'
  return [mine, await read(PUBLIC)].find(signed) ?? original
}
