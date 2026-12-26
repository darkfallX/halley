import { statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type Picture, first, wantsSharp } from '../src/sky/pictures.ts'

const size = (name: string) => statSync(new URL(`../public/sky/${name}.webp`, import.meta.url)).size

describe('the pictures of the sky', () => {
  it('lights the cities only when it is dark', () => {
    expect(first('dark')).toContain('lights')
    expect(first('light')).not.toContain('lights')
  })
  it('leaves the Moon for later', () => {
    for (const theme of ['dark', 'light'] as const) expect(first(theme)).not.toContain('moon')
  })
  it('needs less than 260 KB for the first view', () => {
    expect(first('dark').reduce((sum, name) => sum + size(name), 0)).toBeLessThan(260_000)
  })
  it('has a sharper one of each', () => {
    for (const name of ['earth', 'lights', 'clouds', 'moon'] satisfies Picture[]) expect(size(`${name}-sharp`)).toBeGreaterThan(size(name))
  })
  it('fetches the sharper ones only for wide screens, and never for someone who saves data', () => {
    expect(wantsSharp(1440, undefined)).toBe(true)
    expect(wantsSharp(1440, { saveData: false })).toBe(true)
    expect(wantsSharp(390, undefined)).toBe(false)
    expect(wantsSharp(1440, { saveData: true })).toBe(false)
  })
})
