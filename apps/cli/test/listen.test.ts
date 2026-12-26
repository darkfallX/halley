import type { Halley, Incident } from '@orbit/sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { incidents } from '../src/listen.ts'

afterEach(() => void vi.restoreAllMocks())

it('lists each incident with its place, its reason and the look that shows it, and admits when it cannot tell', async () => {
  const said: string[] = []
  vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
  const began = { why: 'it would lose 3.37%', stoppedAt: 'Stellar DEX', observation: 'aa' }
  const one = (detail: object, ended: string | null = null) =>
    ({ started: '2026-12-25T13:26:00Z', ended, network: 'mainnet', title: 'T', detail }) as unknown as Incident
  const list = [
    one({ why: 'gone', observation: 'bb', now: 'unavailable', first: began }),
    one({ ...began, now: 'unknown', first: null }),
    one({ why: null, limit: true, outcome: 'this did not get better' }, '2026-12-25T14:26:00Z'),
  ]
  await incidents({ openFirst: async () => list } as unknown as Halley)
  expect(said.map(l => l.trim().replace(/ +/g, ' '))).toEqual([
    '2026-12-25 13:26 STILL GOING mainnet T',
    'it would lose 3.37%, at Stellar DEX. Look aa',
    '2026-12-25 13:26 CANNOT TELL NOW mainnet T',
    'it would lose 3.37%, at Stellar DEX. Look aa',
    '2026-12-25 13:26 closed after 60 min mainnet T',
    'this did not get better',
  ])
})
