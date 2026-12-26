import { generateKeyPairSync } from 'node:crypto'
import { expect, it } from 'vitest'
import { signedHeaders } from '../../packages/alerts/src/send.ts'
import { inWords, receiver } from './listen.ts'

const halley = generateKeyPairSync('ed25519')
const key = halley.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const at = Date.parse('2026-12-26T12:00:00Z')
const body = JSON.stringify({
  type: 'alert',
  what: 'started',
  incident: {
    key: 'mainnet/R11/10000000',
    title: '$1 would not get home by "Out through an Aquarius pool, home on the Stellar DEX"',
    detail: { stoppedAt: 'Aquarius USDC/EURC pool', why: 'trading in this pool is switched off' },
  },
})
// These headers are made by the same code that signs Halley's real messages.
const headers = signedHeaders('number-1', body, halley.privateKey, at / 1_000)

it('says what stopped, where and why', () => {
  const message = receiver(key)(headers, body, at + 5_000)
  expect(message?.type === 'alert' && inWords(message)).toBe(
    'STARTED: $1 would not get home by "Out through an Aquarius pool, home on the Stellar DEX" (Aquarius USDC/EURC pool: trading in this pool is switched off)',
  )
})
it('believes nothing that Halley did not sign', () => {
  const read = receiver(key)
  const stranger = signedHeaders('number-1', body, generateKeyPairSync('ed25519').privateKey, at / 1_000)
  for (const [h, b] of [
    [stranger, body],
    [headers, body.replace('started', 'over')],
    [{ ...headers, 'halley-id': 'number-2' }, body],
    [{ ...headers, 'halley-time': String(at / 1_000 + 1) }, body],
    [{ ...headers, 'halley-signature': 'rubbish' }, body],
    [{}, body],
  ] as const)
    expect(() => read(h, b, at)).toThrow('Halley did not sign this')
})
it('turns down an old message, and gives a repeated one only once', () => {
  const read = receiver(key)
  expect(() => read(headers, body, at + 301_000)).toThrow('this is too old')
  expect(read(headers, body, at + 299_000)).toMatchObject({ type: 'alert' })
  expect(read(headers, body, at + 299_000)).toBeNull()
})
