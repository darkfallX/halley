import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { verifyJourney } from '@orbit/journeys'
import { signerOf } from '@orbit/setup'
import type { Halley, JourneyReport } from '@orbit/sdk'

/** Through the public API, like a visitor would. */
export async function runTrip(halley: Halley, route: string | undefined) {
  const all = await halley.journeys()
  const journey = all.find(j => j.id === route)
  if (!journey) {
    if (route) console.log(`There is no "${route}".\n`)
    console.log('Choose one with --route:\n')
    for (const j of all) console.log(`  ${j.id}  ${j.name.padEnd(26)} ${j.apps.join(', ')}`)
    if (route) process.exitCode = 1
    return
  }
  console.log(`${journey.name}\n${journey.about}\n`)
  const began = Date.now()
  const { id } = await halley.startJourney(journey.id)
  for await (const { body } of halley.watch(id)) {
    if (
      body.step === undefined ||
      ![
        'OBSERVED',
        'SUBMITTED',
        'RECONCILED',
        'CHECKED',
        'UNSUPPORTED',
        'REJECTED_PREFLIGHT',
        'REJECTED_ONCHAIN',
        'UNKNOWN_SUBMISSION',
        'AWAITING_EXTERNAL',
      ].includes(String(body.to))
    )
      continue
    const step = journey.steps[Number(body.step)] ?? journey.steps.find(s => s.name === body.step)
    console.log(
      `${((Date.now() - began) / 1000).toFixed(1).padStart(6)}s  ${(step?.name ?? String(body.step)).padEnd(10)} ${String(body.to)}`,
    )
  }
  const bundle = await halley.receipt(id).catch(() => null)
  const { journey: report } = await halley.run(id)
  if (!report || !bundle) {
    console.log('That trip could not run, because of a problem on our side. Please try again.')
    process.exitCode = 1
    return
  }
  show(report)
  const folder = `evidence/journeys/${report.state === 'COMPLETED' ? report.route : id}`
  await mkdir(folder, { recursive: true })
  await Promise.all(Object.entries(bundle).map(([name, text]) => writeFile(`${folder}/${name}`, text)))
  console.log(`\nSaved in ${folder}. Check it yourself: pnpm orbit journey verify --bundle ${folder}`)
  if (report.state !== 'COMPLETED') process.exitCode = 1
}

function show(r: JourneyReport) {
  console.log()
  for (const s of r.steps) {
    console.log(`${s.what}\n    ${s.app}: ${s.result}${s.why ? `. ${s.why}` : ''}`)
    if (s.protectedBy) console.log(`    Protected by: ${s.protectedBy}`)
    if (s.tx) console.log(`    ${s.tx.network} ${s.tx.hash}${s.tx.sentBy === 'us' ? '' : ` (sent by ${s.tx.sentBy})`}`)
    for (const c of s.checks.filter(c => !c.ok)) console.log(`    ! ${c.what}: expected ${c.expected}, found ${c.found}`)
  }
  const checks = r.steps.flatMap(s => s.checks)
  console.log(`\n${r.state}. ${checks.filter(c => c.ok).length} of ${checks.length} checks passed.`)
  if (r.problem) console.log(`! ${r.problem}`)
  for (const m of r.missing) console.log(`Not done: ${m}`)
  for (const l of r.limits) console.log(`Note: ${l}`)
}

export async function checkJourney(folder: string | undefined) {
  if (!folder) throw new Error('say which one with --bundle evidence/journeys/<route>')
  const files = Object.fromEntries(
    await Promise.all((await readdir(folder)).map(async n => [n, await readFile(`${folder}/${n}`, 'utf8')] as const)),
  )
  const rows = await verifyJourney(files, await signerOf(files))
  for (const r of rows)
    console.log(`${r.verdict === 'verified' ? 'ok ' : 'NO '} ${r.what}${r.verdict === 'verified' ? '' : `: ${r.verdict}`}`)
  const good = rows.filter(r => r.verdict === 'verified').length
  console.log(`${good} of ${rows.length} confirmed`)
  if (good !== rows.length) process.exitCode = 1
}
