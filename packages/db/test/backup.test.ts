import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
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
const crossing = (runId: string, sourceTx: string) => ({ runId, seq: 0, direction: 'to-arc', sourceTx, amount: '10000000', recipient: '0xabc' })

it('goes back to a backup, keeps what was there, and does not forget money that left after it', async () => {
  const store = await openStore(folder)
  const [before, after] = [randomUUID(), randomUUID()]
  await store.createRun(before, lap(before, 'R05'))
  await store.saveCrossing(crossing(before, 'left-before'))
  // Made while the database is busy.
  const [file] = await Promise.all([store.backUp(copies, 3), ...Array.from({ length: 10 }, (_, i) => store.createRun(randomUUID(), lap(`busy-${i}`)))])
  await store.createRun(after, lap(after, 'R05'))
  await store.saveCrossing(crossing(after, 'left-after'))
  await store.close()

  const { movedTo, addedBack } = await restore(file, folder)
  expect(existsSync(movedTo!)).toBe(true)
  expect(addedBack).toEqual(['left-after'])
  const again = await openStore(folder)
  expect((await again.crossings('unfinished')).map(c => c.source_tx)).toEqual(['left-before', 'left-after'])
  expect((await again.run(after))!.state).toBe('RECOVERY_REQUIRED') // known, but never started again
  expect(await again.claimRun(['R05'])).toMatchObject({ id: before })
  await again.close()
}, 120_000)

it('reads past a line that a crash cut short', async () => {
  const store = await openStore(folder)
  const file = await store.backUp(copies, 3)
  await store.close()
  await appendFile(`${folder}.left.jsonl`, '\n{"runId":"half')
  const again = await openStore(folder)
  const id = randomUUID()
  await again.createRun(id, lap(id, 'R05'))
  await again.saveCrossing(crossing(id, 'whole'))
  await again.close()
  expect((await restore(file, folder)).addedBack).toEqual(['whole'])
}, 120_000)

it('keeps only the newest copies', async () => {
  const store = await openStore(folder)
  for (let i = 0; i < 3; i++) {
    await store.backUp(copies, 2)
    await new Promise(wait => setTimeout(wait, 1_000)) // names go by the second
  }
  await store.close()
  expect(await backups(copies)).toHaveLength(2)
  expect(readdirSync(copies)).toHaveLength(2)
})
