import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { openStore } from '@orbit/db'
import type { Bundle } from '@orbit/evidence'
import { ReadOnlyNetwork, observe, type Watch } from '@orbit/mirror'
import { recover, verifyLap, type Manifest } from '@orbit/routes'
import { Halley } from '@orbit/sdk'
import { connect } from '@orbit/stellar'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { amount: { type: 'string', default: '1' }, bundle: { type: 'string' }, server: { type: 'string', default: 'http://127.0.0.1:8787' }, route: { type: 'string' }, 'read-only': { type: 'boolean' }, json: { type: 'boolean' } },
})
const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))

if (positionals[0] === 'run') await run()
else if (positionals[0] === 'verify' && values.bundle) await verify(values.bundle)
else if (positionals[0] === 'mirror') await mirror()
else if (positionals[0] === 'reconcile') await reconcile()
else console.log('Usage:\n  pnpm orbit run [--amount 1] [--server URL]\n  pnpm orbit verify --bundle evidence/<run>\n  pnpm orbit mirror [--route R02] [--json]   (looks at the real network, sends nothing)\n  pnpm orbit reconcile   (only while the server is stopped)')

/** Does exactly what a visitor's browser does, through the same public API. */
async function run() {
  const halley = new Halley(values.server)
  const began = Date.now()
  const { id } = await halley.startLap(values.amount)
  for await (const event of halley.watch(id)) {
    const { step, to, venue, paid, received, refusedWith } = event.body
    const detail = [venue, paid && `paid ${paid}`, received && `received ${received}`, refusedWith && `refused with code ${refusedWith}`].filter(Boolean).join(', ')
    console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(5)}s  ${step === undefined ? 'lap   ' : `step ${step}`}  ${to ?? 'REQUESTED'}  ${detail}`)
  }
  const bundle = await halley.receipt(id).catch(() => null)
  const { report } = await halley.run(id)
  if (!report || !bundle) {
    console.log('That lap could not run, because of a problem on our side. Please try again.')
    process.exitCode = 1
    return
  }
  const folder = `evidence/${id}`
  await mkdir(folder, { recursive: true })
  await Promise.all(Object.entries(bundle).map(([name, text]) => writeFile(`${folder}/${name}`, text)))
  const { state, stoppedAt, accounting } = report
  console.log(`${state}${stoppedAt ? `: stopped at ${stoppedAt.venueName} (${stoppedAt.step}), ${stoppedAt.reason}` : ''}. Returned ${accounting.returned} of ${accounting.deployed}. Receipt: ${folder}`)
}

async function verify(folder: string) {
  const names = await readdir(folder)
  const bundle: Bundle = Object.fromEntries(await Promise.all(names.map(async n => [n, await readFile(`${folder}/${n}`, 'utf8')] as const)))
  const verdicts = await verifyLap(bundle, manifest)
  console.table(verdicts)
  if (Object.values(verdicts).some(v => v !== 'verified')) process.exitCode = 1
}

async function reconcile() {
  const [chain, store] = [await connect(), await openStore('.data/db')]
  try {
    const found = await recover(store, chain)
    console.log(found.length ? found : 'Nothing was left unfinished.')
  } finally {
    await store.close()
  }
}

/** Needs no server, key or account: it only reads the real network. */
async function mirror() {
  const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
  const seen = await observe(new ReadOnlyNetwork(watch), values.route ? [values.route] : undefined)
  if (values.json) return console.log(JSON.stringify(seen, null, 2))
  const usd = (text: string) => (Number(text) / 1e14).toFixed(5)
  console.log(`The real Stellar network, read-only. ${seen.at}, ledger ${seen.ledgers?.from} to ${seen.ledgers?.to}, from ${seen.provider}.\nNothing is sent and no real money moves. Network fees are not counted.\n`)
  for (const [coin, p] of Object.entries(seen.prices)) {
    console.log(`${coin}  ${p.usd ? `$${usd(p.usd)}` : 'no agreed price'}  ${p.used.map(u => `${u.source} ${usd(u.usd)}`).join(', ')}${p.rejected.length ? `  (not used: ${p.rejected.map(r => `${r.source}, ${r.why}`).join('; ')})` : ''}`)
  }
  for (const [coin, i] of Object.entries(seen.issuers)) if (i) console.log(`${coin}'s issuer ${i.canFreeze ? 'can' : 'cannot'} freeze it, ${i.canTakeBack ? 'can' : 'cannot'} take it back, and ${i.mustApproveHolders ? 'must' : 'does not have to'} approve who holds it.`)
  const units = (atoms: string) => (Number(atoms) / 1e7).toLocaleString('en', { maximumFractionDigits: 4 })
  for (const route of new Set(seen.laps.map(l => l.route))) {
    const laps = seen.laps.filter(l => l.route === route)
    console.log(`\n${route}  ${laps[0]!.name}`)
    for (const l of laps) console.log(`  $${units(l.amount).padEnd(7)} ${l.state.padEnd(20)} ${l.returned ? `back: ${units(l.returned)}` : `stops at ${l.stoppedAt}`}${l.why ? `  (${l.why})` : ''}`)
  }
  for (const text of [...seen.changedCode.map(c => `${c} is running different code from the code we checked`), ...seen.problems, ...seen.skippedProviders]) console.log(`\n! ${text}`)
}
