import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto'
import { canonical, digest, sha256 } from '@orbit/domain'

export { type LastingKey, isSignedForGood, lastingKey, signForGood } from './lasting.ts'

export type Bundle = Record<string, string>
/** `forgotten`: nobody can look this up any more. That says nothing against the receipt. */
export type Verdict = 'verified' | 'mismatch' | 'missing' | 'unsupported' | 'forgotten'
type Manifest = { schema: 1; runId: string; network: string; files: Record<string, string>; publicKey: string; signature: string }

/** Stellar secret keys, signed envelopes and access tokens must never leave in a bundle. */
const SECRETS: [string, RegExp][] = [
  ['a Stellar secret key', /\bS[A-D][A-Z2-7]{54}\b/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an access token', /\bBearer\s+[\w.~+/-]{16,}/i],
  ['a signed envelope', /"(signedXdr|signed_envelope|envelopeXdr)"\s*:/i],
]

export function sealBundle(info: { runId: string; network: string }, files: Bundle, key: KeyObject): Bundle {
  for (const [name, text] of Object.entries(files)) {
    if (name === 'manifest.json' || name.includes('..') || name.startsWith('/')) throw new Error(`file name not allowed: ${name}`)
    const leak = SECRETS.find(([, pattern]) => pattern.test(text))
    if (leak) throw new Error(`${name} contains ${leak[0]}`)
  }
  const body = {
    schema: 1 as const,
    ...info,
    files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(text)])),
    publicKey: createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64'),
  }
  const signature = sign(null, Buffer.from(digest('manifest', body)), key).toString('base64')
  return { ...files, 'manifest.json': canonical({ ...body, signature }) }
}

/**
 * Checks each file on its own. `pinnedKey` must come from somewhere other than the
 * bundle: a signature checked against the bundle's own key proves nothing about who made it.
 */
export function verifyBundle(bundle: Bundle, pinnedKey?: string): Record<string, Verdict> {
  const text = bundle['manifest.json']
  if (!text) return { 'manifest.json': 'missing' }
  let manifest: Manifest
  try {
    manifest = JSON.parse(text)
    if (manifest.schema !== 1) return { 'manifest.json': 'unsupported' }
    const { signature, ...body } = manifest
    const key = createPublicKey({ key: Buffer.from(pinnedKey ?? manifest.publicKey, 'base64'), type: 'spki', format: 'der' })
    const good = verify(null, Buffer.from(digest('manifest', body)), key, Buffer.from(signature, 'base64'))
    if (!good) return { 'manifest.json': 'mismatch' }
  } catch {
    return { 'manifest.json': 'mismatch' }
  }
  const result: Record<string, Verdict> = { 'manifest.json': 'verified', signer: pinnedKey ? 'verified' : 'unsupported' }
  for (const [name, hash] of Object.entries(manifest.files)) {
    const file = bundle[name]
    result[name] = file === undefined ? 'missing' : sha256(file) === hash ? 'verified' : 'mismatch'
  }
  for (const name of Object.keys(bundle)) result[name] ??= 'unsupported'
  return result
}
