import { readFile, writeFile } from 'node:fs/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { sha256 } from '@orbit/domain'
import { ledgerFile, openLedger } from './archive.ts'

/**
 * Opens and checks ledgers on another processor core, and passes on only the transactions that mention something we follow.
 * Opening one takes a second or more, so what it found is kept for next time.
 */
const { folder, marks } = workerData as { folder: string; marks: Uint8Array[] }
const kind = sha256(Buffer.concat(marks)).slice(0, 8)
parentPort!.on('message', async (ledger: number) => {
  try {
    const path = `${folder}/${ledger}.${kind}.json`
    const earlier = await readFile(path, 'utf8').catch(() => null)
    if (earlier) return parentPort!.postMessage(JSON.parse(earlier))
    const { transactions, ...closed } = await openLedger(await ledgerFile(ledger, folder))
    const kept = transactions
      .map(t => Buffer.from(t.toXDR()))
      .filter(bytes => marks.some(m => bytes.includes(Buffer.from(m))))
      .map(bytes => bytes.toString('base64'))
    await writeFile(path, JSON.stringify({ closed, kept }))
    parentPort!.postMessage({ closed, kept })
  } catch (error) {
    parentPort!.postMessage({ failed: `ledger ${ledger}: ${(error as Error).message}` })
  }
})
