import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { xdr } from '@stellar/stellar-sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type Closed, type Fact, build, load, seal, verify } from '../src/index.ts'
import { MARKS } from '../src/read.ts'

const SWITCHED = 65_855_436
const kept = JSON.parse(await readFile(new URL('./ledgers.json', import.meta.url), 'utf8')) as Record<
  string,
  { at: number; kept: string[] }
>
const asked = vi.hoisted((): { marks: Uint8Array[] }[] => [])
const opened = (ledger: number): Closed => ({
  ledger,
  at: kept[ledger]?.at ?? ledger,
  hash: '',
  previous: '',
  file: '',
  transactions: (kept[ledger]?.kept ?? []).map(t => xdr.TransactionResultMetaV1.fromXDR(t, 'base64')),
})
// The archive is far away and large. Here it holds only our samples.
vi.mock('../src/archive.ts', async original => ({
  ...(await original<typeof import('../src/archive.ts')>()),
  async *openMany(ledgers: number[], _folder: string, marks: Uint8Array[]) {
    asked.push({ marks })
    yield opened(ledgers[0]!)
  },
  download: async (ledger: number) => ledger,
  openLedger: async (ledger: number) => opened(ledger),
}))

let folder: string
beforeEach(async () => {
  asked.length = 0
  folder = await mkdtemp(join(tmpdir(), 'records-'))
  vi.stubGlobal('fetch', async () => ({ json: async () => ({}) }))
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(folder, { recursive: true })
})

it('builds every record with its own ledger filter', async () => {
  for (const name of ['february', 'august-ordinary', 'december'] as const) await build(name, folder)
  expect(asked.map(a => a.marks)).toEqual([MARKS.february, MARKS.august, MARKS.december])
})

it('finds out a record that starts with something else than the ledgers show', async () => {
  const { data } = await load('december')
  const before = async (opening: Fact[]) => {
    await writeFile(join(folder, 'december.json'), JSON.stringify(seal({ ...data, opening })))
    const checks = await verify('december', { sample: 0, folder })
    return checks.find(c => c.what.startsWith(`Ledger ${SWITCHED}: before it`))
  }
  expect(await before(data.opening)).toMatchObject({ ok: true, detail: '3 pools' })
  expect(await before(data.opening.map(f => (f.kind === 'stable' ? { ...f, fee: f.fee + 1 } : f)))).toMatchObject({ ok: false })
})
