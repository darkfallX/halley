import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { openStore } from '@orbit/db'
import type { Bundle } from '@orbit/evidence'
import { recover, verifyLap, type Manifest } from '@orbit/routes'
import { Halley } from '@orbit/sdk'
import { connect } from '@orbit/stellar'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { amount: { type: 'string', default: '1' }, bundle: { type: 'string' }, server: { type: 'string', default: 'http://127.0.0.1:8787' } },
})
const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))

if (positionals[0] === 'run') await run()
else if (positionals[0] === 'verify' && values.bundle) await verify(values.bundle)
else if (positionals[0] === 'reconcile') await reconcile()
else console.log('Usage:\n  pnpm orbit run [--amount 1] [--server URL]\n  pnpm orbit verify --bundle evidence/<run>\n  pnpm orbit reconcile   (only while the server is stopped)')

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
