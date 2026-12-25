import { parseUnits } from '@orbit/domain'
import { type Bundle, verifyBundle } from '@orbit/evidence'
import { type Manifest, codeIn } from '@orbit/routes'
import type { ExperimentReport } from '@orbit/sdk'
import { answerOf, connect, publicRecord } from '@orbit/stellar'

type Operations = { _embedded: { records: { asset_balance_changes?: { amount: string }[] }[] } }
const AMOUNT = /^\d+\.?\d*$/

/**
 * Looks everything up again: how each transaction ended, how much it moved, and which code it gave.
 * It uses the files and the committed key, and never asks our server. `words` holds the answers of transactions whose receipt was
 * signed without them.
 */
export async function verifyExperiment(
  bundle: Bundle,
  m: Pick<Manifest, 'evidenceKey'>,
  words: Record<string, string> = {},
): Promise<{ what: string; verdict: string }[]> {
  const rows = Object.entries(verifyBundle(bundle, m.evidenceKey)).map(([what, verdict]) => ({ what, verdict: verdict as string }))
  if (rows.some(r => r.verdict !== 'verified')) return rows
  const report = JSON.parse(bundle['experiment.json']!) as ExperimentReport
  const horizon = <T>(path: string) => publicRecord<T>(`/transactions/${path}`)
  const add = (what: string, claimed: unknown, found: unknown) =>
    rows.push({
      what,
      verdict: found === null ? 'missing' : String(claimed) === String(found) ? 'verified' : `mismatch: Stellar says ${found}`,
    })

  const shouldFail = new Set(report.checks.filter(c => c.proof === 'failed on-chain').map(c => c.hash))
  for (const hash of new Set([...report.timeline, ...report.checks].flatMap(x => x.hash ?? []))) {
    const found = await horizon<{ successful: boolean }>(hash)
    add(`${hash.slice(0, 10)} ${shouldFail.has(hash) ? 'failed' : 'went through'}`, !shouldFail.has(hash), found?.successful)
  }
  for (const c of report.checks) {
    if (!c.hash) continue
    const short = `${c.hash.slice(0, 10)} ${c.what}`
    if (c.proof === 'recorded refusal') {
      const found = await answerOf(c.hash, c.words ?? words[c.hash])
      if (typeof found === 'string') rows.push({ what: short, verdict: found })
      else add(short, c.found, codeIn(found.answer))
    } else if (c.proof === 'failed on-chain' && AMOUNT.test(c.found)) {
      // The ledger keeps no reason for what it undid, not even a fingerprint. Only a server that remembers can tell.
      const code = await (await connect()).failureCode(c.hash)
      if (code === undefined) rows.push({ what: short, verdict: 'forgotten' })
      else add(short, c.found, code ?? 'no reason')
    } else if (c.proof === 'settled' && AMOUNT.test(c.found) && c.found !== '0') {
      const page = await horizon<Operations>(`${c.hash}/operations`)
      const moved = page?._embedded.records.flatMap(r => r.asset_balance_changes ?? []).map(x => parseUnits(x.amount, 7)) ?? null
      const wanted = parseUnits(c.found, 7)
      add(short, wanted, moved && (moved.includes(wanted) ? wanted : `movements of ${moved.join(' and ') || 'nothing'}`))
    }
  }
  return rows
}
