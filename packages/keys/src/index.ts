import { type KeyObject, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { Keypair } from '@stellar/stellar-sdk'

const FOLDER = '.data'
const FILE = `${FOLDER}/testnet-keys.json`
export const ROLES = [
  'issuer',
  'admin',
  'feeder1',
  'feeder2',
  'reporter1',
  'reporter2',
  'reporter3',
  'owner',
  'sponsor',
  'seller',
  'traveller',
  'notary',
  'prices',
] as const
export type Role = (typeof ROLES)[number]

/** The public half, written the way receipts carry it. */
export const publicKeyOf = (key: KeyObject) => createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64')

/** Throwaway test network keys. They are made here, kept in an ignored folder, and hold nothing of value. */
export async function loadKeys() {
  let saved: Record<string, string>
  try {
    saved = JSON.parse(await readFile(FILE, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    saved = Object.fromEntries(ROLES.map(role => [role, Keypair.random().secret()]))
    saved.evidence = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    await mkdir(FOLDER, { recursive: true })
    await writeFile(FILE, JSON.stringify(saved, null, 2), { mode: 0o600, flag: 'wx' })
  }
  const missing = ROLES.filter(role => !saved[role])
  if (missing.length || !saved.arc) {
    // A newer version needs more keys. The old ones stay exactly as they are.
    for (const role of missing) saved[role] = Keypair.random().secret()
    saved.arc ??= `0x${randomBytes(32).toString('hex')}`
    await writeFile(`${FILE}.new`, JSON.stringify(saved, null, 2), { mode: 0o600 })
    await rename(`${FILE}.new`, FILE)
  }
  return {
    ...(Object.fromEntries(ROLES.map(role => [role, Keypair.fromSecret(saved[role]!)])) as Record<Role, Keypair>),
    evidence: createPrivateKey(saved.evidence!),
    /** For Arc's test network, on the other side of the bridge. */
    arc: saved.arc as `0x${string}`,
  }
}
