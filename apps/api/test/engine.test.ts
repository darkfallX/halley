import { NoAnswer } from '@orbit/stellar'
import { expect, it } from 'vitest'
import { ourFault } from '../src/engine.ts'

it('says that a silent server broke a run off, and tells strangers nothing else about our insides', () => {
  const silence = "Stellar's test server gave no usable answer for 180 seconds"
  expect(ourFault(new NoAnswer(silence))).toBe(silence)
  expect(ourFault(new Error('ENOENT: C:\\halley\\.data\\testnet-keys.json'))).toBe('our worker hit a problem')
  expect(ourFault('anything')).toBe('our worker hit a problem')
})
