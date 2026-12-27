import { createHash, createPrivateKey, generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isSignedForGood, lastingKey, signForGood } from '../src/index.ts'

const receipt = createHash('sha256').update('a receipt').digest('hex')
/** The key and the signature that the tests of the contract use too. So both sides are held to the same bytes. */
const [publicKey, signature] = readFileSync('contracts/contract-tests/tests/lasting-signature.txt', 'utf8')
  .trim()
  .split('\n')
  .map(line => Buffer.from(line, 'hex')) as [Buffer, Buffer]
/** Thrown away long ago: 32 bytes of 7. */
const example = createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 7)]),
  format: 'der',
  type: 'pkcs8',
})

describe('a signature that outlasts a quantum computer', () => {
  it('has the sizes of ML-DSA-65', () => {
    expect([publicKey.length, signature.length]).toEqual([1952, 3309])
  })
  it('comes from a key that is the same after every restart, and different for every copy', () => {
    const key = lastingKey(example)
    expect(Buffer.from(key.publicKey).equals(publicKey)).toBe(true)
    expect(key.id).toBe(createHash('sha256').update(publicKey).digest('hex'))
    expect(lastingKey(generateKeyPairSync('ed25519').privateKey).id).not.toBe(key.id)
  })
  it('holds for one receipt of one signer only', () => {
    const key = lastingKey(example)
    const made = signForGood(receipt, key)
    expect(isSignedForGood(receipt, made, key.publicKey)).toBe(true)
    expect(isSignedForGood(receipt, signature, publicKey)).toBe(true)
    const other = createHash('sha256').update('another receipt').digest('hex')
    expect(isSignedForGood(other, made, key.publicKey)).toBe(false)
    expect(isSignedForGood(receipt, made, lastingKey(generateKeyPairSync('ed25519').privateKey).publicKey)).toBe(false)
    made[100]! ^= 1
    expect(isSignedForGood(receipt, made, key.publicKey)).toBe(false)
  })
  it('refuses to sign anything that is no fingerprint', () => {
    for (const wrong of ['', 'abc', `${receipt}00`, receipt.toUpperCase()])
      expect(() => signForGood(wrong, lastingKey(example))).toThrow('fingerprint')
  })
})
