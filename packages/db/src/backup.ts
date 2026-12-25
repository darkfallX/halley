import { createWriteStream, existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { PGlite } from '@electric-sql/pglite'
import { claim } from './lock.ts'
import { tarOf } from './tar.ts'

export type Left = { runId: string; seq: number; direction: string; sourceTx: string; amount: string; recipient: string }

/**
 * Money that is on its way between two networks is also written down here, outside the database. So a restored backup,
 * which has never heard of it, still learns that it must be delivered.
 */
const journalOf = (folder: string) => `${folder}.left.jsonl`
// Each entry starts on a new line, so one that was cut short cannot spoil the next.
export const writeDown = (folder: string, left: Left) =>
  appendFile(journalOf(folder), `\n${JSON.stringify({ ...left, at: new Date().toISOString() })}`, { mode: 0o600 })
async function writtenDown(folder: string): Promise<(Left & { at: string })[]> {
  const text = await readFile(journalOf(folder), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  // A crash can cut a line short. Whatever it was about had not been sent yet.
  return text
    .split('\n')
    .filter(line => line.endsWith('}'))
    .map(line => JSON.parse(line))
}

const NAME = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.tar\.gz$/
/** Copies may use this much of the disk, and must leave this much free. On a small one there are fewer, but never none. */
const SHARE = 0.2
const SPARE = 100 * 1024 * 1024
type Disk = { free: number; size: number }
export const diskOf = async (folder: string): Promise<Disk> => {
  const { bavail, blocks, bsize } = await statfs(folder)
  return { free: bavail * bsize, size: blocks * bsize }
}
/**
 * Everyone waits only while the files are read, which took a second for 170 MB. They are packed afterwards, and each piece
 * is let go once it is. The database's own way holds everything in memory three times over, and holds everyone up for longer.
 */
async function copyTo(path: string, db: Pick<PGlite, 'runExclusive'>, folder: string) {
  const pieces: Buffer[] = []
  await db.runExclusive(async () => {
    for await (const piece of tarOf(folder)) pieces.push(piece)
  })
  const oneByOne = function* () {
    while (pieces.length) yield pieces.shift()!
  }
  await pipeline(oneByOne, createGzip(), createWriteStream(path, { mode: 0o600 }))
}

/** Saves a whole copy of the database while it keeps working. Keeps the newest few, or fewer on a small disk. Returns its path. */
export async function backUp(
  db: Pick<PGlite, 'runExclusive'>,
  folder: string,
  into: string,
  keep: number,
  measure = diskOf,
): Promise<string> {
  await mkdir(into, { recursive: true, mode: 0o700 })
  for (const name of await readdir(into)) if (name.endsWith('.part')) await rm(join(into, name)) // cut short by a crash
  const path = join(into, `${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.tar.gz`)
  // Renamed only when it is whole, so half a copy never looks like a good one.
  try {
    await copyTo(`${path}.part`, db, folder)
    await rename(`${path}.part`, path)
  } catch (error) {
    await rm(`${path}.part`, { force: true }) // on a full disk, half a copy would only make things worse
    throw error
  }
  const old = (await backups(into)).slice(1).reverse()
  const sizes = await Promise.all(old.map(async name => (await stat(join(into, name))).size))
  let { free, size } = await measure(into)
  let used = (await stat(path)).size + sizes.reduce((a, b) => a + b, 0)
  for (const [n, name] of old.entries()) {
    if (old.length - n < keep && used <= size * SHARE && free >= SPARE) break
    await rm(join(into, name))
    used -= sizes[n]!
    free += sizes[n]!
  }
  return path
}
/** Newest first. */
export async function backups(folder: string): Promise<string[]> {
  return (await readdir(folder).catch(() => []))
    .filter(name => NAME.test(name))
    .sort()
    .reverse()
}

/**
 * Puts a backup in place of the database. The database that was there is moved aside, never deleted.
 * Crossings that began after the backup are added back, for the next worker to finish.
 */
export async function restore(file: string, folder: string): Promise<{ movedTo: string | null; addedBack: string[] }> {
  const letGo = claim(folder)
  try {
    const copy = new Blob([await readFile(file)], { type: 'application/x-gzip' })
    const fresh = `${folder}.restoring`
    await rm(fresh, { recursive: true, force: true })
    await mkdir(dirname(folder), { recursive: true })
    const db = new PGlite(fresh, { loadDataDir: copy })
    const addedBack: string[] = []
    try {
      for (const c of await writtenDown(folder)) {
        if ((await db.query('select 1 from crossings where source_tx = $1', [c.sourceTx])).rows.length) continue
        await db.query(
          `insert into runs (id, network, actor, idempotency_key, request_digest, route, state) values ($1, 'testnet', 'restored', $1, '', 'R05', 'RECOVERY_REQUIRED') on conflict do nothing`,
          [c.runId],
        )
        await db.query(
          'insert into crossings (run_id, seq, direction, source_tx, amount, recipient, created_at) values ($1, $2, $3, $4, $5, $6, $7)',
          [c.runId, c.seq, c.direction, c.sourceTx, c.amount, c.recipient, c.at],
        )
        addedBack.push(c.sourceTx)
      }
    } finally {
      await db.close()
    }
    const movedTo = existsSync(folder) ? `${folder}.before-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}` : null
    if (movedTo) await rename(folder, movedTo)
    await rename(fresh, folder)
    return { movedTo, addedBack }
  } finally {
    letGo()
  }
}
