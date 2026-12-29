import { afterEach, expect, it, vi } from 'vitest'
import { whenSeen } from '../src/lib/api.ts'

const tab = (hidden: boolean) => {
  const page = Object.assign(new EventTarget(), { hidden })
  vi.stubGlobal('document', page)
  return () => {
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
  }
}
afterEach(() => vi.unstubAllGlobals())

it('asks at once in a tab that somebody looks at', () => {
  const ask = vi.fn()
  tab(false)
  whenSeen(ask)
  expect(ask).toHaveBeenCalledOnce()
})

it('asks in a tab that was opened behind another as soon as somebody looks at it, and only once', () => {
  const ask = vi.fn()
  const look = tab(true)
  whenSeen(ask)
  expect(ask).not.toHaveBeenCalled()
  look()
  look()
  expect(ask).toHaveBeenCalledOnce()
})

it('asks nothing for a page that was left before anybody looked', () => {
  const ask = vi.fn()
  const look = tab(true)
  whenSeen(ask)()
  look()
  expect(ask).not.toHaveBeenCalled()
})
