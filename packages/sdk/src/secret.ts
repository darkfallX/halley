import type { PreparedCard } from './index.ts'

/**
 * For whoever breaks a private copy of the route: makes a key, signs one prepared break, and sends it to Stellar. Everything here
 * runs on your side, and nothing goes to Halley's server. Works in browsers and in Node.
 */
type Secret = Parameters<typeof crypto.subtle.sign>[1]
/** A key that was made right here. The secret half cannot be read out, not even by the page that made it. */
export type Key = { secret: Secret; raw: Uint8Array<ArrayBuffer>; account: string }

const NETWORK = 'Test SDF Network ; September 2015'
const SERVERS = ['https://soroban-testnet.stellar.org', 'https://soroban-rpc.testnet.stellar.gateway.fm']
const text = new TextEncoder()
const sha = async (data: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', data))
const hex = (data: Uint8Array) => [...data].map(b => b.toString(16).padStart(2, '0')).join('')
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const join = (...parts: ArrayLike<number>[]) => Uint8Array.from(parts.flatMap(part => Array.from(part)))

export async function newKey(): Promise<Key> {
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as { privateKey: Secret; publicKey: Secret }
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return { secret: pair.privateKey, raw, account: accountOf(raw) }
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
/** How Stellar writes a public key: a G, the key and a checksum, five bits a letter. */
export function accountOf(key: Uint8Array): string {
  const bytes = [6 << 3, ...key]
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1
  }
  const bits = [...bytes, crc & 255, (crc >> 8) & 255].map(b => b.toString(2).padStart(8, '0')).join('')
  return (bits.match(/.{5}/g) ?? []).map(five => LETTERS[Number.parseInt(five, 2)]).join('')
}

/** Where the size of a cheat stands in a prepared transaction: the name of the call, one argument, a whole number. */
const SIZE = join(text.encode('set_short_delivery\0\0'), u32(1), u32(3))
function setCheat(raw: Uint8Array, hundredths: number) {
  let found = 0
  for (let i = 0; i + SIZE.length + 4 <= raw.length; i += 4) {
    if (!SIZE.every((byte, n) => raw[i + n] === byte)) continue
    raw.set(u32(hundredths), i + SIZE.length)
    found++
  }
  if (found !== 2) throw new Error('This break is not what it says it is, so we did not sign it.')
}

/**
 * Signs a break, with a size that only this page knows. A transaction without a signature ends in "none follow", four zeros. What is
 * signed is the network's name and everything before those, hashed.
 */
export async function signCard({ unsigned, hash }: PreparedCard, key: Key, cheat: number | null) {
  const raw = Uint8Array.from(atob(unsigned), c => c.charCodeAt(0))
  if (cheat !== null) setCheat(raw, cheat)
  const body = raw.subarray(0, -4)
  const mine = await sha(join(await sha(text.encode(NETWORK)), body))
  if (cheat === null && hex(mine) !== hash) throw new Error('This break is not what it says it is, so we did not sign it.')
  const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', key.secret, mine))
  const signed = join(body, u32(1), key.raw.subarray(-4), u32(64), signature)
  return { hash: hex(mine), signed: btoa(String.fromCharCode(...signed)) }
}

const wait = (ms: number) => new Promise(done => setTimeout(done, ms))
async function ask<T>(method: string, params: object): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      const answer = await fetch(SERVERS[tries % 2]!, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      const { result } = (await answer.json()) as { result?: T }
      if (result) return result
      throw new Error('no result')
    } catch {
      if (tries === 5) throw new Error('Stellar does not answer. Check your connection and try again.')
      await wait(500 * (tries + 1))
    }
  }
}

/** Straight from here to Stellar. Halley's server hears nothing of it. */
export async function sendCard({ hash, signed }: { hash: string; signed: string }): Promise<{ ledger: number }> {
  await ask('sendTransaction', { transaction: signed })
  for (const end = Date.now() + 60_000; Date.now() < end; await wait(600)) {
    const { status, ledger } = await ask<{ status: string; ledger?: number }>('getTransaction', { hash })
    if (status === 'SUCCESS') return { ledger: ledger! }
    if (status === 'FAILED') throw new Error('Stellar did not take your change. Take another copy.')
  }
  throw new Error('Stellar did not pick up your change. Take another copy.')
}
