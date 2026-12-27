import { type KeyObject, createHash, createHmac } from 'node:crypto'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa'

/** Signed together with every receipt. The notary contract adds the same words before it checks. */
const CONTEXT = Buffer.from('halley receipt v1')
const PURPOSE = 'halley ml-dsa-65 receipt key'

/** `id` is how the notary contract knows this signer: the sha256 of the public key. */
export type LastingKey = { id: string; publicKey: Uint8Array; secretKey: Uint8Array }

/**
 * A quantum-safe key (ML-DSA-65, FIPS 204), worked out from the key that signs the receipts. So a copy of Halley has no
 * second secret to keep, and it is the same key after every restart. Nobody can work back from it to the first one.
 */
export function lastingKey(evidence: KeyObject): LastingKey {
  const first = evidence.export({ type: 'pkcs8', format: 'der' })
  const seed = createHmac('sha256', first).update(PURPOSE).digest()
  const { publicKey, secretKey } = ml_dsa65.keygen(seed)
  return { id: createHash('sha256').update(publicKey).digest('hex'), publicKey, secretKey }
}

/** Signs the fingerprint of a receipt, which is the sha256 of its manifest. */
export const signForGood = (receipt: string, key: LastingKey) => ml_dsa65.sign(key.secretKey, fingerprint(receipt), CONTEXT)
export const isSignedForGood = (receipt: string, signature: Uint8Array, publicKey: Uint8Array) =>
  check(publicKey, fingerprint(receipt), signature, CONTEXT)
/** The library takes the context as its fourth argument, but its types do not say so. */
const check = ml_dsa65.verify as (publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array, context: Uint8Array) => boolean

function fingerprint(receipt: string) {
  if (!/^[0-9a-f]{64}$/.test(receipt)) throw new Error('that is not the fingerprint of a receipt')
  return Buffer.from(receipt, 'hex')
}
