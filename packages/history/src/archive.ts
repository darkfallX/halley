import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { zstdDecompress } from 'node:zlib'
import { sha256 } from '@orbit/domain'
import { xdr } from '@stellar/stellar-sdk'

/** Stellar's complete ledger files, one per ledger, in a public archive. Reading it needs no key or account. */
export const ARCHIVE = 'https://aws-public-blockchain.s3.us-east-2.amazonaws.com/v1.1/stellar/ledgers/pubnet'
const FOLDER = 64_000
const unzip = promisify(zstdDecompress)
export const hex = (h: { value: Uint8Array }) => Buffer.from(h.value).toString('hex')
const upsideDown = (n: number) => (0xffffffff - n).toString(16).toUpperCase().padStart(8, '0')

export function fileUrl(ledger: number) {
  const first = ledger - (ledger % FOLDER)
  return `${ARCHIVE}/${upsideDown(first)}--${first}-${first + FOLDER - 1}/${upsideDown(ledger)}--${ledger}.xdr.zst`
}

/** Reads a file we already have, or fetches it once and keeps it. */
export async function ledgerFile(ledger: number, folder: string): Promise<Uint8Array> {
  const path = `${folder}/${ledger}.zst`
  try {
    return await readFile(path)
  } catch {
    const bytes = await download(ledger)
    await mkdir(folder, { recursive: true })
    await writeFile(`${path}.part`, bytes)
    await rename(`${path}.part`, path)
    return bytes
  }
}

export async function download(ledger: number, fetcher: typeof fetch = fetch): Promise<Uint8Array> {
  for (let tries = 1; ; tries++) {
    try {
      const answer = await fetcher(fileUrl(ledger), { signal: AbortSignal.timeout(60_000) })
      if (!answer.ok) throw new Error(`the archive answered ${answer.status} for ledger ${ledger}`)
      return new Uint8Array(await answer.arrayBuffer())
    } catch (error) {
      if (tries === 5) throw error
      await new Promise(done => setTimeout(done, 1_000 * tries))
    }
  }
}

export type Closed = {
  ledger: number
  at: number
  hash: string
  previous: string
  file: string
  transactions: xdr.TransactionResultMetaV1[]
}

/**
 * Opens a file and checks it against itself. The network's fingerprint covers the header, and the header covers every
 * trade result. It does not cover contract storage, so for that we rely on the archive.
 */
export async function openLedger(bytes: Uint8Array): Promise<Closed> {
  const batch = xdr.LedgerCloseMetaBatch.fromXDR(await unzip(bytes))
  const close = batch.ledgerCloseMetas[0]
  if (batch.ledgerCloseMetas.length !== 1 || close?.type !== 'v2') throw new Error('this is not a ledger file we understand')
  const { ledgerHeader: head, txProcessing } = close.v2
  if (sha256(head.header.toXDR()) !== hex(head.hash)) throw new Error('the ledger does not match its own fingerprint')
  const count = Buffer.alloc(4)
  count.writeUInt32BE(txProcessing.length)
  if (sha256(Buffer.concat([count, ...txProcessing.map(t => t.result.toXDR())])) !== hex(head.header.txSetResultHash))
    throw new Error('the results do not match the ledger')
  return {
    ledger: head.header.ledgerSeq,
    at: Number(head.header.scpValue.closeTime),
    hash: hex(head.hash),
    previous: hex(head.header.previousLedgerHash),
    file: sha256(bytes),
    transactions: txProcessing,
  }
}

/** Opens many ledgers, several at once, and gives them back in order with only the transactions that contain one of the marks. */
export async function* openMany(
  ledgers: number[],
  folder: string,
  marks: Uint8Array[],
  cores = Math.max(1, Math.min(6, availableParallelism() - 2)),
): AsyncGenerator<Closed> {
  type Answer = { closed: Omit<Closed, 'transactions'>; kept: string[] } | { failed: string }
  const answers = ledgers.map(() => Promise.withResolvers<Answer>())
  for (const a of answers) a.promise.catch(() => {})
  let next = 0
  const workers = Array.from({ length: Math.min(cores, ledgers.length) }, () => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: { folder, marks } })
    let mine = -1
    const more = () => {
      mine = next++
      if (mine < ledgers.length) worker.postMessage(ledgers[mine])
    }
    worker.on('message', (answer: Answer) => {
      answers[mine]!.resolve(answer)
      more()
    })
    worker.on('error', error => answers.forEach(a => a.reject(error)))
    more()
    return worker
  })
  try {
    for (const { promise } of answers) {
      const answer = await promise
      if ('failed' in answer) throw new Error(answer.failed)
      yield { ...answer.closed, transactions: answer.kept.map(bytes => xdr.TransactionResultMetaV1.fromXDR(bytes, 'base64')) }
    }
  } finally {
    await Promise.all(workers.map(w => w.terminate()))
  }
}
