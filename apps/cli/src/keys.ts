import { createPrivateKey, generateKeyPairSync } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { Keypair } from '@stellar/stellar-sdk'

const FOLDER = '.data'
const FILE = `${FOLDER}/testnet-keys.json`
export const ROLES = ['issuer', 'admin', 'feeder1', 'feeder2', 'reporter1', 'reporter2', 'reporter3', 'owner'] as const
export type Role = (typeof ROLES)[number]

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
  return {
    ...(Object.fromEntries(ROLES.map(role => [role, Keypair.fromSecret(saved[role]!)])) as Record<Role, Keypair>),
    evidence: createPrivateKey(saved.evidence!),
  }
}
