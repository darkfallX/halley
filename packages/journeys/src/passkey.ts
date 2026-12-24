import { type KeyObject, createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import type { SmartAccountConfig } from 'smart-account-kit'

type WebAuthn = NonNullable<SmartAccountConfig['webAuthn']>
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest()

/**
 * A passkey made in software, standing in for a phone or laptop. It does what a real one does: it belongs to one
 * website, and will not sign for any other. The private key never leaves this object.
 */
export class Passkey implements WebAuthn {
  readonly id = randomBytes(32).toString('base64url')
  readonly #site: string
  readonly #origin: string
  readonly #key: KeyObject
  readonly #publicKey: KeyObject
  #count = 0
  constructor(origin: string) {
    this.#origin = origin
    this.#site = new URL(origin).hostname
    ;({ privateKey: this.#key, publicKey: this.#publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }))
  }
  /** 65 bytes, not compressed. */
  get publicKey() {
    return this.#publicKey.export({ type: 'spki', format: 'der' }).subarray(-65)
  }

  startRegistration: WebAuthn['startRegistration'] = async ({ optionsJSON }) => {
    this.#mustBeOurs(optionsJSON.rp.id)
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: this.#client('webauthn.create', optionsJSON.challenge).toString('base64url'),
        attestationObject: '',
        publicKey: this.publicKey.toString('base64url'),
        publicKeyAlgorithm: -7,
        transports: ['internal'],
      },
    }
  }

  startAuthentication: WebAuthn['startAuthentication'] = async ({ optionsJSON }) => {
    this.#mustBeOurs(optionsJSON.rpId)
    if (optionsJSON.allowCredentials?.length && !optionsJSON.allowCredentials.some(c => c.id === this.id))
      throw new Error('this device does not have that passkey')
    const client = this.#client('webauthn.get', optionsJSON.challenge)
    const count = Buffer.alloc(4)
    count.writeUInt32BE(++this.#count)
    // 0x1d: someone was there, was recognised, and the key may be backed up, as with a phone.
    const device = Buffer.concat([sha(this.#site), Buffer.from([0x1d]), count])
    const signature = sign('sha256', Buffer.concat([device, sha(client)]), this.#key)
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: client.toString('base64url'),
        authenticatorData: device.toString('base64url'),
        signature: signature.toString('base64url'),
      },
    }
  }

  #client(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.#origin, crossOrigin: false }))
  }
  #mustBeOurs(site: string | undefined) {
    if (site !== this.#site) throw new Error(`this passkey belongs to ${this.#site}, not to ${site}`)
  }
}

const HALF = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n / 2n
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
/** The network accepts only the smaller of the two equally valid signatures, as 64 plain bytes. */
export function compact(der: Buffer): Buffer {
  const part = (at: number) => ({
    value: BigInt(`0x${der.subarray(at + 2, at + 2 + der[at + 1]!).toString('hex')}`),
    end: at + 2 + der[at + 1]!,
  })
  const r = part(2)
  const s = part(r.end)
  const hex = (n: bigint) => n.toString(16).padStart(64, '0')
  return Buffer.from(hex(r.value) + hex(s.value > HALF ? N - s.value : s.value), 'hex')
}
