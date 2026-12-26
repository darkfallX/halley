import { statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type Picture, fetchRest, first, wantsSharp } from '../src/sky/pictures.ts'
import { paint } from '../src/sky/worlds.ts'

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
    expect(wantsSharp(1440, undefined, true)).toBe(true)
    expect(wantsSharp(1440, { saveData: false }, true)).toBe(true)
    expect(wantsSharp(390, undefined, true)).toBe(false)
    expect(wantsSharp(1440, { saveData: true }, true)).toBe(false)
  })
  it('spares a computer that is slow already', () => {
    expect(wantsSharp(1440, undefined, false)).toBe(false)
  })
  it('takes the clouds as an amount, and everything else as a colour', () => {
    const colours = (['earth', 'lights', 'clouds', 'moon'] as const).filter(name => paint(name, {} as ImageBitmap).colorSpace === 'srgb')
    expect(colours).toEqual(['earth', 'lights', 'moon'])
  })
})

describe('what is fetched after take-off', () => {
  /** Notes what is asked for. The names in `lost` do not come, as often as they are listed. */
  async function rest(sharp: boolean, lost: Picture[] = [], have = new Set<Picture>(['earth', 'clouds'])) {
    const asked: string[] = []
    await fetchRest({
      have,
      more: async (names, sharp = false) => {
        asked.push(names.join(' ') + (sharp ? ' sharp' : ''))
        const at = lost.findIndex(one => names.includes(one))
        if (at >= 0) throw new Error(`no picture of the ${lost.splice(at, 1)[0]}`)
        for (const one of names) have.add(one)
      },
      sharper: async () => sharp,
      pause: async () => asked.push('pause'),
      missing: () => {},
    })
    return asked
  }
  it('is the Moon, and sharper pictures only where they are wanted', async () => {
    expect(await rest(false)).toEqual(['moon'])
    expect(await rest(true)).toEqual(['moon', 'earth clouds moon sharp'])
    expect(await rest(false, [], new Set(['earth', 'clouds', 'moon']))).toEqual([])
  })
  it('goes on without a Moon that did not come, and asks for it again', async () => {
    expect(await rest(true, ['moon'])).toEqual(['moon', 'earth clouds sharp', 'pause', 'moon'])
    expect(await rest(false, ['moon', 'moon'])).toEqual(['moon', 'pause', 'moon'])
  })
  it('keeps what it has when the sharper ones do not come', async () => {
    expect(await rest(true, ['earth'])).toEqual(['moon', 'earth clouds moon sharp'])
  })
})
