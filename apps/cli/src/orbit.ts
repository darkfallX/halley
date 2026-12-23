import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { openStore } from '@orbit/db'
import { canonical, formatUnits, parseUnits, sha256 } from '@orbit/domain'
import { sealBundle, verifyBundle, type Bundle } from '@orbit/evidence'
import { openJudge, reconcileOpen, runLap, type LapReport, type Manifest } from '@orbit/routes'
import { TESTNET, address, bytes, call, connect, i128, struct, symbol, u32 } from '@orbit/stellar'
import { loadKeys } from './keys.ts'

const { positionals, values } = parseArgs({ allowPositionals: true, options: { amount: { type: 'string', default: '1' }, bundle: { type: 'string' } } })
const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))

if (positionals[0] === 'run') await run()
else if (positionals[0] === 'verify' && values.bundle) await check(values.bundle)
else if (positionals[0] === 'reconcile') await reconcile()
else console.log('Usage:\n  pnpm orbit run [--amount 1]\n  pnpm orbit verify --bundle evidence/<run>\n  pnpm orbit reconcile')

async function run() {
  const [keys, chain, store] = [await loadKeys(), await connect(), await openStore('.data/db')]
  try {
    const atoms = parseUnits(values.amount, 7)
    console.log('Making a fresh test account. No wallet or real money is involved.')
    const judge = await openJudge(chain, manifest, keys.admin, atoms)
    const report = await runLap({ chain, store, manifest, judge, keepers: [keys.feeder1, keys.feeder2], atoms, log: console.log })
    const events = await store.events(report.runId)
    const files: Bundle = {
      'route.json': canonical({ id: 'R01', policy: manifest.policy, guard: manifest.guard, pools: manifest.pools, assets: manifest.assets }),
      'report.json': canonical(report),
      'events.ndjson': events.map(e => canonical(e)).join('\n'),
      'verify.md': `Run \`pnpm orbit verify --bundle evidence/${report.runId}\`.\nIt checks every file here, then looks up each transaction on Horizon.\nODUSD and ODEUR are lab test tokens. They are not real currencies.\n`,
    }
    const bundle = sealBundle({ runId: report.runId, network: TESTNET.name }, files, keys.evidence)
    const folder = `evidence/${report.runId}`
    await mkdir(folder, { recursive: true })
    await Promise.all(Object.entries(bundle).map(([name, text]) => writeFile(`${folder}/${name}`, text)))

    const measured = report.legs.at(-1)!.ledger
    const lap = struct({
      route: symbol('OUT'),
      max_amount: i128(atoms),
      health: u32(1),
      measured_ledger: u32(measured),
      expires_ledger: u32(measured + 720),
      digest: bytes(sha256(bundle['manifest.json']!)),
    })
    for (const reporter of [keys.reporter1, keys.reporter2]) await chain.send(reporter, call(manifest.registry, 'report', address(reporter.publicKey()), lap))
    console.log(`Home with ${formatUnits(BigInt(report.accounting.returned), 7)} of ${formatUnits(atoms, 7)}. Receipt: ${folder}`)
  } finally {
    await store.close()
  }
}

/** Uses only the bundle, the committed manifest and Horizon. It never opens our database. */
async function check(folder: string) {
  const names = await readdir(folder)
  const bundle: Bundle = Object.fromEntries(await Promise.all(names.map(async n => [n, await readFile(`${folder}/${n}`, 'utf8')] as const)))
  const verdicts: Record<string, string> = verifyBundle(bundle, manifest.evidenceKey)
  const report: LapReport = JSON.parse(bundle['report.json'] ?? '{"legs":[]}')
  for (const leg of report.legs) {
    const moves = await transfers(leg.hash)
    const sent = moves?.filter(m => m.from === report.owner).map(m => m.atoms)
    const got = moves?.filter(m => m.to === report.owner).map(m => m.atoms)
    verdicts[`${leg.name} ${leg.hash.slice(0, 8)}`] = !moves ? 'missing' : `${sent}` === leg.paid && `${got}` === leg.received ? 'verified' : 'mismatch'
  }
  if (report.refusal) {
    const moves = await transfers(report.refusal.hash)
    verdicts[`refusal ${report.refusal.hash.slice(0, 8)}`] = !moves ? 'missing' : moves.length === 0 ? 'verified' : 'mismatch'
  }
  const [out, home] = report.legs
  verdicts['sums add up'] = out && home && out.received === home.paid && out.paid === report.accounting.deployed && home.received === report.accounting.returned ? 'verified' : 'mismatch'
  console.table(verdicts)
  if (Object.values(verdicts).some(v => v !== 'verified')) process.exitCode = 1
}

/** Token movements as recorded by Horizon, or null if it has no successful transaction with this hash. */
async function transfers(hash: string) {
  const answer = await fetch(`${TESTNET.horizon}/transactions/${hash}/operations`)
  if (answer.status === 404) return null
  if (!answer.ok) throw new Error(`Horizon answered ${answer.status}`)
  const records = ((await answer.json()) as { _embedded: { records: { transaction_successful: boolean; asset_balance_changes?: { from: string; to: string; amount: string }[] }[] } })._embedded.records
  if (!records.length || !records.every(r => r.transaction_successful)) return null
  return records.flatMap(r => r.asset_balance_changes ?? []).map(c => ({ from: c.from, to: c.to, atoms: parseUnits(c.amount, 7).toString() }))
}

async function reconcile() {
  const [chain, store] = [await connect(), await openStore('.data/db')]
  try {
    const found = await reconcileOpen(store, chain)
    console.log(found.length ? found : 'Nothing was left unfinished.')
  } finally {
    await store.close()
  }
}
