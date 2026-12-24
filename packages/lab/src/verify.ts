import { parseUnits } from '@orbit/domain'
import { type Bundle, verifyBundle } from '@orbit/evidence'
import type { Manifest } from '@orbit/routes'
import type { ExperimentReport } from '@orbit/sdk'
import { TESTNET, connect } from '@orbit/stellar'
import { scValToNative } from '@stellar/stellar-sdk'
import { codeOf } from './bench.ts'

type Operations = { _embedded: { records: { asset_balance_changes?: { amount: string }[] }[] } }
const AMOUNT = /^\d+\.?\d*$/

/**
 * Looks everything up again: how each transaction ended and how much it moved (Horizon), and which code it gave (Stellar RPC).
 * It uses the files and the committed key, and never asks our server.
 */
export async function verifyExperiment(bundle: Bundle, m: Pick<Manifest, 'evidenceKey'>): Promise<{ what: string; verdict: string }[]> {
  const rows = Object.entries(verifyBundle(bundle, m.evidenceKey)).map(([what, verdict]) => ({ what, verdict: verdict as string }))
  if (rows.some(r => r.verdict !== 'verified')) return rows
  const report = JSON.parse(bundle['experiment.json']!) as ExperimentReport
  const chain = await connect()
  const horizon = async <T>(path: string) => {
    const answer = await fetch(`${TESTNET.horizon}/transactions/${path}`)
    if (answer.status === 404) return null
    if (!answer.ok) throw new Error(`Horizon answered ${answer.status}`)
    return (await answer.json()) as T
  }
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
      // Stellar RPC keeps results for about a week. After that Horizon can still show the transaction, but not the code.
      const outcome = await chain.server.getTransaction(c.hash)
      add(
        short,
        c.found,
        outcome.status === 'SUCCESS' ? codeOf({ value: outcome.returnValue && scValToNative(outcome.returnValue) }) : null,
      )
    } else if (c.proof === 'failed on-chain' && AMOUNT.test(c.found)) {
      add(short, c.found, await chain.failureCode(c.hash))
    } else if (c.proof === 'settled' && AMOUNT.test(c.found) && c.found !== '0') {
      const page = await horizon<Operations>(`${c.hash}/operations`)
      const moved = page?._embedded.records.flatMap(r => r.asset_balance_changes ?? []).map(x => parseUnits(x.amount, 7)) ?? null
      const wanted = parseUnits(c.found, 7)
      add(short, wanted, moved && (moved.includes(wanted) ? wanted : `movements of ${moved.join(' and ') || 'nothing'}`))
    }
  }
  return rows
}
