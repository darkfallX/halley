import type { KeyObject } from 'node:crypto'
import type { RunEvent } from '@orbit/db'
import { canonical, parseUnits } from '@orbit/domain'
import { type Bundle, sealBundle, verifyBundle } from '@orbit/evidence'
import type { Manifest } from '@orbit/routes'
import type { JourneyReport, JourneyTx, Move } from '@orbit/sdk'
import { TESTNET } from '@orbit/stellar'
import type { Hex } from 'viem'
import { ARC_USDC, arc, arcMoves } from './crossing.ts'
import { horizon } from './money.ts'

const HOW = `Run \`pnpm orbit journey verify --bundle <this folder>\`.
It checks the signature and every file here. Then it looks up each transaction on Horizon, Stellar's public history, or on Arc's own network, and compares how it ended and what really moved with what this report says.
Only test coins were used. They have no value.
`

export function sealJourney(report: JourneyReport, events: RunEvent[], key: KeyObject): Bundle {
  return sealBundle(
    { runId: report.runId, network: TESTNET.name },
    { 'journey.json': canonical(report), 'events.ndjson': events.map(e => canonical(e)).join('\n'), 'verify.md': HOW },
    key,
  )
}

type Effect = {
  type: string
  account: string
  contract?: string
  asset_type?: string
  asset_code?: string
  asset_issuer?: string
  amount?: string
}
/** What one transaction did to each balance, as Horizon recorded it. Network fees are not in here, and we do not count them either. */
async function changesIn(hash: string): Promise<Map<string, bigint>> {
  const sums = new Map<string, bigint>()
  for (let path: string | null = `/transactions/${hash}/effects?limit=200`; path; ) {
    const page: { _links: { next: { href: string } }; _embedded: { records: Effect[] } } | null = await horizon(path)
    const records: Effect[] = page?._embedded.records ?? []
    for (const e of records) {
      const sign = /_credited$/.test(e.type) ? 1n : /_debited$/.test(e.type) ? -1n : 0n
      if (!sign || !e.amount) continue
      const who = e.type.startsWith('contract_') ? e.contract! : e.account
      const key = `${who} ${e.asset_type === 'native' ? 'XLM' : `${e.asset_code}:${e.asset_issuer}`}`
      sums.set(key, (sums.get(key) ?? 0n) + sign * parseUnits(e.amount, 7))
    }
    path = records.length === 200 ? page!._links.next.href.replace(TESTNET.horizon, '') : null
  }
  return sums
}

export type Row = { what: string; verdict: string }
/** Uses the files, the committed key and public records. It never asks our own server. */
export async function verifyJourney(bundle: Bundle, m: Pick<Manifest, 'evidenceKey'>): Promise<Row[]> {
  const rows: Row[] = Object.entries(verifyBundle(bundle, m.evidenceKey)).map(([what, verdict]) => ({ what, verdict }))
  if (rows.some(r => r.verdict !== 'verified')) return rows
  const report = JSON.parse(bundle['journey.json']!) as JourneyReport
  for (const step of report.steps) {
    if (!step.tx) continue
    const { hash, ok, moves, ledger, network } = step.tx
    const label = `${step.name}: ${hash.slice(0, 10)}`
    if (network === 'arc-testnet') {
      rows.push(...(await onArc(label, step.tx)))
      continue
    }
    const found = await horizon<{ successful: boolean; ledger: number }>(`/transactions/${hash}`)
    rows.push({
      what: `${label} ${ok ? 'went through' : 'was turned down'} in ledger ${ledger}`,
      verdict: !found
        ? 'missing'
        : found.successful === ok && found.ledger === ledger
          ? 'verified'
          : `mismatch: Stellar says ${found.successful ? 'it went through' : 'it failed'}, in ledger ${found.ledger}`,
    })
    if (!found) continue
    const changed = ok ? await changesIn(hash) : new Map<string, bigint>()
    for (const move of moves)
      rows.push({ what: `${label} ${describe(move)}`, verdict: compare(changed.get(`${move.who} ${move.coin}`) ?? 0n, move) })
    // A report could also lie by leaving something out.
    for (const who of new Set(moves.map(x => x.who))) {
      const hidden = [...changed].filter(([key, atoms]) => atoms && key.startsWith(who) && !moves.some(x => key === `${x.who} ${x.coin}`))
      if (hidden.length)
        rows.push({
          what: `${label} nothing left out`,
          verdict: `mismatch: Stellar also shows ${hidden.map(([key, atoms]) => `${atoms} ${key.split(' ')[1]}`).join(', ')}`,
        })
    }
  }
  return rows
}
/** The same questions, put to Arc's own public record. */
async function onArc(label: string, tx: JourneyTx): Promise<Row[]> {
  const found = await arc.getTransactionReceipt({ hash: tx.hash as Hex }).catch(error => {
    if (/could not be found/i.test(String(error))) return null
    throw error
  })
  const what = `${label} ${tx.ok ? 'went through' : 'was turned down'} on Arc in block ${tx.ledger}`
  if (!found) return [{ what, verdict: 'missing' }]
  const good = (found.status === 'success') === tx.ok && Number(found.blockNumber) === tx.ledger
  const rows: Row[] = [{ what, verdict: good ? 'verified' : `mismatch: Arc says ${found.status}, in block ${found.blockNumber}` }]
  const who = tx.moves[0]?.who ?? found.from
  const real = arcMoves(found, who)
  // Leaving a movement out of the report counts as wrong too.
  if (!tx.moves.length) rows.push({ what: `${label} moved no dollars`, verdict: real === 0n ? 'verified' : `mismatch: Arc says ${real}` })
  for (const move of tx.moves)
    rows.push({ what: `${label} ${describe(move)}`, verdict: compare(move.who === who && move.coin === ARC_USDC ? real : 0n, move) })
  return rows
}
const compare = (found: bigint, move: Move) => (found === BigInt(move.atoms) ? 'verified' : `mismatch: Stellar says ${found}`)
const describe = (m: Move) =>
  `${m.who.slice(0, 6)} ${BigInt(m.atoms) < 0n ? 'sent' : 'received'} ${m.atoms.replace('-', '')} of ${m.coin.split(':')[0]}`
