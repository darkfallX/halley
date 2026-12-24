import { generateKeyPairSync } from 'node:crypto'
import { expect, it } from 'vitest'
import { sealBundle, verifyBundle } from '../src/index.ts'

const pair = () => generateKeyPairSync('ed25519')
const pin = (k: ReturnType<typeof pair>) => k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const ours = pair()
const files = { 'route.json': '{"id":"R01"}', 'accounting.json': '{"returned":"9939980"}' }
const sealed = sealBundle({ runId: 'a', network: 'testnet' }, files, ours.privateKey)

it('verifies a sealed bundle after a round trip through JSON', () => {
  const copy = JSON.parse(JSON.stringify(sealed))
  expect(new Set(Object.values(verifyBundle(copy, pin(ours))))).toEqual(new Set(['verified']))
})

it('names exactly what is wrong', () => {
  expect(verifyBundle({ ...sealed, 'accounting.json': '{"returned":"10000000"}' }, pin(ours))).toMatchObject({
    'accounting.json': 'mismatch',
    'route.json': 'verified',
  })
  const { 'route.json': _, ...missing } = sealed
  expect(verifyBundle(missing, pin(ours))['route.json']).toBe('missing')
  expect(verifyBundle({ ...sealed, 'extra.json': '{}' }, pin(ours))['extra.json']).toBe('unsupported')
  expect(verifyBundle({})).toEqual({ 'manifest.json': 'missing' })
})

it('rejects a perfect bundle signed by someone else', () => {
  const forged = sealBundle({ runId: 'a', network: 'testnet' }, files, pair().privateKey)
  expect(verifyBundle(forged, pin(ours))).toEqual({ 'manifest.json': 'mismatch' })
  expect(verifyBundle(forged).signer).toBe('unsupported') // no pinned key, so the signer is unproven
})

it('refuses to export secrets', () => {
  const leak = (text: string) => () => sealBundle({ runId: 'a', network: 'testnet' }, { 'x.json': text }, ours.privateKey)
  expect(leak(`{"k":"S${'A'.repeat(55)}"}`)).toThrow('secret key')
  expect(leak('{"signedXdr":"AAAA"}')).toThrow('signed envelope')
})
