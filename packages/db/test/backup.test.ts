import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { backUp, writeDown } from '../src/backup.ts'
import { backups, openStore, restore } from '../src/index.ts'

let home: string
let folder: string
let copies: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'halley-'))
  folder = join(home, 'db')
  copies = join(home, 'backups')
})
afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }))
const lap = (id: string, route = 'R01') => ({ network: 'testnet', actor: 'someone', idempotencyKey: id, route, params: {}, steps: ['out'] })
const crossing = (runId: string, sourceTx: string) => ({
  runId,
  seq: 0,
  direction: 'to-arc',
  sourceTx,
  amount: '10000000',
  recipient: '0xabc',
})

it('goes back to a backup, and remembers money that left after it, past a line that a crash cut short', async () => {
  const store = await openStore(folder)
  const [before, after, last] = [randomUUID(), randomUUID(), randomUUID()]
  await store.createRun(before, lap(before, 'R05'))
  await store.saveCrossing(crossing(before, 'left-before'))
  // Made while the database is busy.
  const [file] = await Promise.all([
    store.backUp(copies, 3),
    ...Array.from({ length: 10 }, (_, i) => store.createRun(randomUUID(), lap(`busy-${i}`))),
  ])
  await store.createRun(after, lap(after, 'R05'))
  await store.saveCrossing(crossing(after, 'left-after'))
  await store.close()
  await appendFile(`${folder}.left.jsonl`, '\n{"runId":"half')
  await writeDown(folder, crossing(last, 'left-last'))

  const { movedTo, addedBack } = await restore(file, folder)
  expect(existsSync(movedTo!)).toBe(true)
  expect(addedBack).toEqual(['left-after', 'left-last'])
  const again = await openStore(folder)
  expect((await again.crossings('unfinished')).map(c => c.source_tx)).toEqual(['left-before', 'left-after', 'left-last'])
  expect((await again.run(after))!.state).toBe('RECOVERY_REQUIRED') // known, but never started again
  expect(await again.claimRun(['R05'])).toMatchObject({ id: before })
  await again.close()
}, 300_000)

it('keeps only the newest copies', async () => {
  const db = { dumpDataDir: async () => new Blob(['a copy']) } as unknown as PGlite
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (const second of ['01', '02', '03']) {
      vi.setSystemTime(`2026-12-24T10:00:${second}Z`)
      await backUp(db, copies, 2)
    }
  } finally {
    vi.useRealTimers()
  }
  expect(await backups(copies)).toEqual(['2026-12-24T10-00-03.tar.gz', '2026-12-24T10-00-02.tar.gz'])
  expect(readdirSync(copies)).toHaveLength(2)
})

it('keeps fewer copies on a small disk, but always the newest, and never half of one', async () => {
  const db = { dumpDataDir: async () => new Blob(['ten bytes.']) } as unknown as PGlite
  const full = { dumpDataDir: async () => ({ arrayBuffer: () => Promise.reject(new Error('no space left')) }) } as unknown as PGlite
  const roomy = async () => ({ free: 1e12, size: 125 }) // a fifth of it is room for two copies
  const tight = async () => ({ free: 1e6, size: 1e12 })
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (const second of ['01', '02', '03']) {
      vi.setSystemTime(`2026-12-24T10:00:${second}Z`)
      await backUp(db, copies, 8, roomy)
    }
    expect(await backups(copies)).toEqual(['2026-12-24T10-00-03.tar.gz', '2026-12-24T10-00-02.tar.gz'])
    vi.setSystemTime('2026-12-24T10:00:04Z')
    await backUp(db, copies, 8, tight)
    writeFileSync(join(copies, '2026-12-24T09-00-00.tar.gz.part'), 'cut short by a crash')
    vi.setSystemTime('2026-12-24T10:00:05Z')
    await expect(backUp(full, copies, 8)).rejects.toThrow('no space left')
  } finally {
    vi.useRealTimers()
  }
  expect(readdirSync(copies)).toEqual(['2026-12-24T10-00-04.tar.gz'])
})
