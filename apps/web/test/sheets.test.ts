import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { IN_BAR, SHEETS, sheetOf } from '../src/lib/sheets.ts'

describe('the sheets of the front page', () => {
  const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  it('have a place for every page that the site has, and for no other', () => {
    const pages = [...read('App.tsx').matchAll(/path="\/?([a-z]+)/g)].map(m => m[1]!)
    expect(pages.length).toBeGreaterThan(8)
    expect([...new Set(pages)].sort()).toEqual(SHEETS.flatMap(s => s.pages).sort())
  })
  it('lie on the front page in their own order, and the bar leads only to sheets that are there', () => {
    expect([...read('pages/Home.tsx').matchAll(/<InPile id="(\w+)"/g)].map(m => m[1])).toEqual(SHEETS.map(s => s.id))
    for (const id of IN_BAR) expect(SHEETS.map(s => s.id)).toContain(id)
  })
  it('are found from an address, also from one with something after it', () => {
    expect(sheetOf('/fix')?.id).toBe('get')
    expect(sheetOf('/account/63f6a405')?.id).toBe('check')
    expect(sheetOf('/')).toBeUndefined()
    expect(sheetOf('/nowhere')).toBeUndefined()
  })
})
