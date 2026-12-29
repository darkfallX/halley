import { readFileSync } from 'node:fs'
import { AQUARIUS } from '@orbit/journeys'
import { NOTARY, ORIGINAL, PUBLIC } from '@orbit/setup'
import { expect, it } from 'vitest'
import { deployed } from '../src/deployed.ts'

it('checks every public address in our guides alongside the original deployment', () => {
  const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  const original = json(ORIGINAL)
  const live = json(PUBLIC)
  const places = deployed(original, live, json(NOTARY).contract, json(AQUARIUS).contract)
  const listed = [
    ...`${readFileSync('README.md', 'utf8')}${readFileSync('docs/proof.md', 'utf8')}`.matchAll(/testnet\/contract\/(C[A-Z2-7]{55})/g),
  ].map(m => m[1])
  const ids = new Set(places.filter(p => p.copy !== 'original').map(p => p.id))
  expect(new Set(listed).size).toBeGreaterThanOrEqual(7)
  for (const id of listed) expect(ids.has(id!)).toBe(true)
  expect(places.filter(p => p.name === 'orbit-guard').map(p => p.id)).toEqual([original.guard, live.guard])
  expect(places.filter(p => p.name === 'receipt-notary')).toHaveLength(1)
  expect(() => deployed(original, { ...live, connected: undefined }, json(NOTARY).contract, json(AQUARIUS).contract)).toThrow(/public/)
})
