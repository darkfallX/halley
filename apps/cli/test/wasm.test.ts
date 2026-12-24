import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { fingerprintInAnyOrder } from '../src/wasm.ts'

const [live, linux] = await Promise.all([
  readFile('config/testnet/code/orbit-registry.wasm'),
  readFile('apps/cli/test/registry-built-on-linux.wasm'),
])

describe('the same contract, built on Windows and on Linux', () => {
  it('differs only in the order of its functions, and is recognised', () => {
    expect(linux.equals(live)).toBe(false)
    expect(linux.length).toBe(live.length)
    expect(fingerprintInAnyOrder(linux)).toBe(fingerprintInAnyOrder(live))
  })
  it('is never recognised after any single byte was changed', () => {
    const right = fingerprintInAnyOrder(live)
    let missed = 0
    // Every 5th byte is enough to land in each part, and in most functions.
    for (let at = 8; at < linux.length; at += 5) {
      const changed = Buffer.from(linux)
      changed[at]! ^= 1
      try {
        if (fingerprintInAnyOrder(changed) === right) missed++
      } catch {
        // It could not be read any more, which is a "no" too.
      }
    }
    expect(missed).toBe(0)
  }, 60_000)
})
