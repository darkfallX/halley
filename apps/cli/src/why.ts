/**
 * Why Stellar cancelled the swaps that we ran again. It has to be Soroswap's router, saying that too little would arrive, and not
 * some fault of ours. Stellar's servers forget a reason after about a week, so each one is kept in Stellar's own words.
 *   node apps/cli/src/why.ts        asks for the reasons that we do not have yet, and saves evidence/swaps/refusals.json
 */
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { type Chain, connect, readRefusal } from '@orbit/stellar'

/** Soroswap's router, when the pool pays less than the least in the payment (`RouterInsufficientOutputAmount`). */
export const TOO_LITTLE = 507
const FILE = 'evidence/swaps/refusals.json'
type Ended = { tx: string; ended: string }
type Swaps = { swaps: { router: string; raised?: Ended; now: Ended & { router?: string } }[] }
export const kept = async (): Promise<Record<string, string>> => (existsSync(FILE) ? JSON.parse(await readFile(FILE, 'utf8')).reasons : {})

/** Every cancelled swap in both files, with the router that it went to. */
export async function cancelled() {
  const files = await Promise.all(['thirty', 'dollars-to-euros'].map(f => readFile(`evidence/swaps/${f}.json`, 'utf8')))
  return files
    .flatMap(text => (JSON.parse(text) as Swaps).swaps)
    .flatMap(s => [{ ...s.raised, router: s.router } as Ended & { router: string }, { ...s.now, router: s.now.router ?? s.router }])
    .filter(s => s.ended === 'cancelled')
}

const judge = (no: { code: number; by: string | undefined } | null, router: string) =>
  no?.code === TOO_LITTLE && no.by === router ? 'verified' : `mismatch: ${no ? `${no.by} said ${no.code}` : 'no contract said why'}`

/** One line for the list: Stellar's answer now, or our copy of it once its servers have forgotten. */
export async function whyRow(chain: Pick<Chain, 'refusal'>, name: string, tx: string, router: string) {
  const now = await chain.refusal(tx)
  const copy = now === undefined ? (await kept())[tx] : undefined
  const what = `${name}: the exchange said that too little would arrive${copy ? ', by our copy of its words' : ''}`
  if (now === undefined && !copy) return { what, verdict: 'forgotten' }
  return { what, verdict: judge(copy ? readRefusal(copy) : now!, router) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [chain, reasons] = [await connect(), await kept()]
  for (const { tx, router } of await cancelled()) {
    if (reasons[tx]) continue
    const no = await chain.refusal(tx)
    const verdict = no === undefined ? 'forgotten' : judge(no, router)
    console.log(`${tx.slice(0, 8)} ${verdict}`)
    if (no && verdict === 'verified') reasons[tx] = no.words
  }
  const about =
    "Why each was cancelled: the event in which Soroswap's router said no, as Stellar's test server gave it. Read by apps/cli/src/why.ts"
  await writeFile(FILE, `${JSON.stringify({ about, reasons }, null, 1)}\n`)
  console.log(`${Object.keys(reasons).length} reasons are in ${FILE}`)
}
