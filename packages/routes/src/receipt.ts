import type { KeyObject } from 'node:crypto'
import type { Keypair } from '@stellar/stellar-sdk'
import type { RunEvent } from '@orbit/db'
import { canonical, parseUnits, sha256 } from '@orbit/domain'
import { sealBundle, verifyBundle, type Bundle } from '@orbit/evidence'
import { type Chain, TESTNET, address, answerOf, bytes, call, i128, publicRecord, struct, symbol, u32 } from '@orbit/stellar'
import { type LapReport, WOULD_LOSE_TOO_MUCH } from './lap.ts'
import { codeIn } from './reasons.ts'
import type { Manifest } from './manifest.ts'

const REPORT_LIFE_LEDGERS = 720

export function sealLap(m: Manifest, report: LapReport, events: RunEvent[], key: KeyObject): Bundle {
  return sealBundle(
    { runId: report.runId, network: TESTNET.name },
    {
      'route.json': canonical({ id: 'R01', policy: m.policy, guard: m.guard, pools: m.pools, assets: m.assets }),
      'report.json': canonical(report),
      'events.ndjson': events.map(e => canonical(e)).join('\n'),
      'verify.md': `Run \`pnpm orbit verify --bundle <this folder>\`.\nIt checks every file here, then looks up each transaction on Horizon.\nODUSD and ODEUR are lab test tokens. They are not real currencies.\n`,
    },
    key,
  )
}

/**
 * Tells other contracts whether the dollar came home. Two of the reporters must say the same, and any two will do, so
 * one lost key does not stop the news. All of them are ours, so this is one party's word.
 * A fault of ours is not news about the route, so then it tells them nothing.
 */
export async function publishLap(chain: Chain, m: Manifest, report: LapReport, bundle: Bundle, reporters: Keypair[]) {
  if (report.stoppedAt?.fault === 'ours') return
  const measured = report.legs.at(-1)?.ledger ?? report.startedLedger
  const lap = struct({
    route: symbol('OUT'),
    max_amount: i128(BigInt(report.accounting.deployed)),
    health: u32(report.state === 'COMPLETED' ? 1 : 2),
    measured_ledger: u32(measured),
    expires_ledger: u32(measured + REPORT_LIFE_LEDGERS),
    digest: bytes(sha256(bundle['manifest.json']!)),
  })
  // One after the other: the second signature publishes the lap, so it touches different data than the first.
  let problem: unknown = new Error('there are not enough reporters')
  for (const r of reporters) {
    try {
      const { value } = await chain.send(r, call(m.registry, 'report', address(r.publicKey()), lap))
      if (value === true) return
    } catch (error) {
      problem = error
    }
  }
  // An answer can get lost although the report landed.
  const latest = (await chain.read(m.registry, 'latest', symbol('OUT'))) as { measured_ledger: number } | null
  if (latest?.measured_ledger !== measured) throw problem
}

/**
 * Uses only the bundle, the committed manifest and Stellar's public servers. It never asks our own. `words` holds what our guard
 * answered in laps whose receipt was signed without it.
 */
export async function verifyLap(
  bundle: Bundle,
  m: Pick<Manifest, 'evidenceKey'>,
  words: Record<string, string> = {},
): Promise<Record<string, string>> {
  const verdicts: Record<string, string> = verifyBundle(bundle, m.evidenceKey)
  const report: LapReport = JSON.parse(bundle['report.json'] ?? '{"legs":[]}')
  for (const leg of report.legs) {
    const moves = await transfers(leg.hash)
    const sent = moves?.filter(t => t.from === report.owner).map(t => t.atoms)
    const got = moves?.filter(t => t.to === report.owner).map(t => t.atoms)
    verdicts[`${leg.name} ${leg.hash.slice(0, 8)}`] = !moves
      ? 'missing'
      : `${sent}` === leg.paid && `${got}` === leg.received
        ? 'verified'
        : 'mismatch'
  }
  if (report.refusal) {
    const { hash, code } = report.refusal
    const moves = await transfers(hash)
    verdicts[`refusal ${hash.slice(0, 8)}`] = !moves ? 'missing' : moves.length === 0 ? 'verified' : 'mismatch'
    const said = await answerOf(hash, report.refusal.words ?? words[hash])
    verdicts[`refusal ${hash.slice(0, 8)}, code ${code}`] =
      typeof said === 'string' ? said : codeIn(said.answer) === code ? 'verified' : 'mismatch'
  }
  // A dollar that came home proves nothing about our guard if the last trade was refused for some other reason.
  if (report.state === 'COMPLETED')
    verdicts['refused for losing too much'] = report.refusal?.code === WOULD_LOSE_TOO_MUCH ? 'verified' : 'mismatch'
  const [out, home] = report.legs
  const adds = out
    ? out.paid === report.accounting.deployed &&
      (home
        ? out.received === home.paid && home.received === report.accounting.returned
        : report.accounting.returned === '0' && out.received === report.accounting.leftOver)
    : report.accounting?.returned === report.accounting?.deployed && report.accounting !== undefined
  verdicts['sums add up'] = adds ? 'verified' : 'mismatch'
  return verdicts
}

/** Token movements as Horizon recorded them, or null if it has no successful transaction with this hash. */
async function transfers(hash: string) {
  type Page = {
    _embedded: { records: { transaction_successful: boolean; asset_balance_changes?: { from: string; to: string; amount: string }[] }[] }
  }
  const records = (await publicRecord<Page>(`/transactions/${hash}/operations`))?._embedded.records
  if (!records?.length || !records.every(r => r.transaction_successful)) return null
  return records
    .flatMap(r => r.asset_balance_changes ?? [])
    .map(c => ({ from: c.from, to: c.to, atoms: parseUnits(c.amount, 7).toString() }))
}
