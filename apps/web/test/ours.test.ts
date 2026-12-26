import { afterEach, expect, it, vi } from 'vitest'
import { isOurBrowser, noteOurs } from '../src/lib/ours.ts'

afterEach(() => vi.unstubAllGlobals())

it('counts a browser as ours only after it was told so, until it is told otherwise', () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  })
  noteOurs('?amount=5')
  expect(isOurBrowser()).toBe(false)
  noteOurs('?ours=yes')
  noteOurs('')
  expect(isOurBrowser()).toBe(true)
  noteOurs('?ours=no')
  expect(isOurBrowser()).toBe(false)
})
it('takes a browser that keeps nothing for a visitor', () => {
  vi.stubGlobal('localStorage', undefined)
  noteOurs('?ours=yes')
  expect(isOurBrowser()).toBe(false)
})
