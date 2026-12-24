import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { claim } from './lock.ts'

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
/** Saves a whole copy of the database while it keeps working, and keeps only the newest few. Returns its path. */
export async function backUp(db: PGlite, into: string, keep: number): Promise<string> {
  await mkdir(into, { recursive: true, mode: 0o700 })
  const copy = await db.dumpDataDir('gzip')
  const path = join(into, `${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.tar.gz`)
  // Renamed only when it is whole, so half a copy never looks like a good one.
  await writeFile(`${path}.part`, Buffer.from(await copy.arrayBuffer()), { mode: 0o600 })
  await rename(`${path}.part`, path)
  for (const old of (await backups(into)).slice(keep)) await rm(join(into, old))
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
