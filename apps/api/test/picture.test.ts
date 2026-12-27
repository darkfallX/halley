import type { Mirror } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { lossesPicture } from '../src/picture.ts'

const lap = (route: string, venue: string, more: object) => ({
  route,
  amount: '10000000000',
  stops: [{ venue, from: 'USDC', to: 'EURC', state: 'healthy', received: null, lossBps: null, ...more }],
})
const mirror = (laps: object[], current = true) =>
  ({ latest: { at: '2026-12-27T04:33:10.147Z', laps }, routes: [], current }) as unknown as Mirror
const fine = lap('R02', 'Stellar DEX', { received: '9363290881', lossBps: -19 })
const bad = lap('R03', 'Soroswap USDC/EURC pool', { state: 'unsafe_under_policy', received: '8302640238', lossBps: 1116 })

it('shows what is lost, what arrives, and when we looked', () => {
  const picture = lossesPicture(mirror([bad, fine]))
  expect(picture).toContain('>$112 below the reference price on $1,000.<')
  for (const words of ['at or above', ', 936.32 EURC quoted', '$112 below', ', 830.26 EURC quoted', 'Seen on 2026-12-27 at 04:33 UTC.'])
    expect(picture).toContain(words)
  expect(picture).not.toContain('last 24 hours')
  const routes = [{ route: 'R03', amount: '10000000000', limit: true, hoursTooMuch: 24 }]
  expect(lossesPicture({ ...mirror([bad, fine]), routes } as unknown as Mirror)).not.toContain('last 24 hours')
  expect(picture.indexOf('own exchange')).toBeLessThan(picture.indexOf('Soroswap pool'))
})
it('claims no loss when there is none', () => {
  const picture = lossesPicture(mirror([fine]))
  expect(picture).toContain('Quotes for $1,000 are within 0.5% or better.')
  expect(picture).not.toContain('class="red"')
})
it('shows no number from a look that is too old, or that told us nothing', () => {
  for (const blind of [mirror([bad], false), mirror([]), { ...mirror([]), latest: null }]) {
    const picture = lossesPicture(blind)
    expect(picture).toContain('We cannot see the real network right now, so we will not guess.')
    expect(picture).not.toMatch(/EURC quoted|\$\d+ below/)
  }
})
it('writes a name as words, never as a part of the picture', () => {
  const picture = lossesPicture(mirror([lap('R02', '<script>"&', { received: '1', lossBps: 0 })]))
  expect(picture).toContain('&lt;script>&quot;&amp;')
  expect(picture).not.toContain('<script')
})

it('keeps a missing quote separate from an available one', () => {
  const picture = lossesPicture(mirror([fine, lap('R11', 'Aquarius', { state: 'unknown' })]))
  expect(picture).toContain('cannot tell')
  expect(picture).not.toContain('Every way')
})
