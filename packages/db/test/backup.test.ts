import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { backUp, writeDown } from '../src/backup.ts'
import { backups, openStore, restore } from '../src/index.ts'
import { tarOf } from '../src/tar.ts'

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

/** A folder that nothing else is using. */
function quietFolder() {
  mkdirSync(folder)
  writeFileSync(join(folder, 'one'), 'something to copy')
  return { runExclusive: <T>(work: () => Promise<T>) => work() }
}

it('copies every file and folder exactly, whatever its size', async () => {
  const files = { empty: 0, block: 512, over: 513, 'deep/er/large': 2_500_001 }
  const contents = Object.fromEntries(Object.entries(files).map(([name, size]) => [name, randomBytes(size)]))
  mkdirSync(join(folder, 'deep/er/nothing in it'), { recursive: true })
  for (const [name, content] of Object.entries(contents)) writeFileSync(join(folder, name), content)
  const pieces: Buffer[] = []
  for await (const piece of tarOf(folder)) pieces.push(piece)
  const tar = Buffer.concat(pieces)

  const found: Record<string, Buffer | null> = {}
  let at = 0
  for (; tar[at]; ) {
    const text = (from: number, length: number) => tar.toString('utf8', at + from, at + from + length).split('\0')[0]!
    const [name, size, sum] = [text(0, 100), Number.parseInt(text(124, 12), 8), Number.parseInt(text(148, 8), 8)]
    const head = Buffer.from(tar.subarray(at, at + 512)).fill(' ', 148, 156)
    expect(head.reduce((a, b) => a + b, 0)).toBe(sum)
    found[name.slice(1)] = text(156, 1) === '5' ? null : tar.subarray(at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
  }
  expect(tar.length - at).toBe(1_024)
  expect(found).toEqual({ ...contents, deep: null, 'deep/er': null, 'deep/er/nothing in it': null })
})

it('keeps only the newest copies', async () => {
  const db = quietFolder()
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (const second of ['01', '02', '03']) {
      vi.setSystemTime(`2026-12-24T10:00:${second}Z`)
      await backUp(db, folder, copies, 2)
    }
  } finally {
    vi.useRealTimers()
  }
  expect(await backups(copies)).toEqual(['2026-12-24T10-00-03.tar.gz', '2026-12-24T10-00-02.tar.gz'])
  expect(readdirSync(copies)).toHaveLength(2)
})

it('keeps fewer copies on a small disk, but always the newest, and never half of one', async () => {
  const db = quietFolder()
  const full = { runExclusive: () => Promise.reject(new Error('no space left')) }
  const roomy = async (into: string) => ({ free: 1e12, size: 12.5 * statSync(join(into, readdirSync(into)[0]!)).size }) // a fifth of it is room for two copies
  const tight = async () => ({ free: 1e6, size: 1e12 })
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (const second of ['01', '02', '03']) {
      vi.setSystemTime(`2026-12-24T10:00:${second}Z`)
      await backUp(db, folder, copies, 8, roomy)
    }
    expect(await backups(copies)).toEqual(['2026-12-24T10-00-03.tar.gz', '2026-12-24T10-00-02.tar.gz'])
    vi.setSystemTime('2026-12-24T10:00:04Z')
    await backUp(db, folder, copies, 8, tight)
    writeFileSync(join(copies, '2026-12-24T09-00-00.tar.gz.part'), 'cut short by a crash')
    vi.setSystemTime('2026-12-24T10:00:05Z')
    await expect(backUp(full, folder, copies, 8)).rejects.toThrow('no space left')
  } finally {
    vi.useRealTimers()
  }
  expect(readdirSync(copies)).toEqual(['2026-12-24T10-00-04.tar.gz'])
})
