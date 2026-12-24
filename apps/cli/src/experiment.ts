import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { verifyExperiment } from '@orbit/lab'
import { signerOf } from '@orbit/setup'
import type { ExperimentReport, Halley } from '@orbit/sdk'

/** Through the public API, like a visitor would. */
export async function runExperiment(halley: Halley, asked: string | undefined) {
  const all = await halley.scenarios()
  // The first one also answers to the name of its test case.
  const scenario = all.find(s => s.id === (asked === 'depth-v1' ? 'small-versus-large' : asked))
  if (!scenario) {
    if (asked) console.log(`There is no "${asked}".\n`)
    console.log('Choose one with --scenario:\n')
    for (const s of all) console.log(`  ${s.id.padEnd(20)} ${s.title} (about ${Math.max(1, Math.round(s.seconds / 60))} min)`)
    if (asked) process.exitCode = 1
    return
  }
  console.log(
    `${scenario.title}\nBroken on purpose: ${scenario.fault}.\nShould happen: ${scenario.expect}.\nTouches: ${scenario.touches}.\n`,
  )
  const { id } = await halley.startExperiment(scenario.id)
  let shown = 0
  for (let state = 'waiting', failures = 0; ; ) {
    const now = await halley.experiment(id).catch(error => {
      if (++failures > 15) throw error
      return null
    })
    if (now) {
      failures = 0
      if (now.state !== state && now.state === 'running') console.log('Started.')
      state = now.state
      for (const m of now.timeline.slice(shown))
        console.log(
          `${m.at.slice(11, 19)}  ${m.who.padEnd(9)} ${m.what === 'fault' ? 'FAULT: ' : m.what === 'restore' ? 'REPAIR: ' : ''}${m.text}`,
        )
      shown = now.timeline.length
      if (state !== 'waiting' && state !== 'running') break
    }
    await new Promise(done => setTimeout(done, 1_500))
  }
  const { state, report } = await halley.experiment(id)
  if (!report) {
    console.log('\nThe server stopped during that experiment. Please run it again.')
    process.exitCode = 1
    return
  }
  console.log()
  for (const [who, text] of Object.entries(report.outcome)) console.log(`${who.padEnd(9)} ${text}`)
  console.log(`\n${report.checks.filter(c => c.ok).length} of ${report.checks.length} checks passed: ${state}.`)
  for (const c of report.checks.filter(c => !c.ok)) console.log(`! ${c.who}, ${c.what}: expected ${c.expected}, found ${c.found}`)
  if (report.problem) console.log(`! our own problem: ${report.problem}`)
  for (const limit of report.limits) console.log(`Not shown: ${limit}`)
  if (state === 'could not finish') {
    console.log('\nNothing was shown either way, so nothing is saved. Please run it again.')
    process.exitCode = 1
    return
  }
  const folder = `evidence/experiments/${scenario.id}`
  await mkdir(folder, { recursive: true })
  await Promise.all(Object.entries(await halley.experimentEvidence(id)).map(([name, text]) => writeFile(`${folder}/${name}`, text)))
  console.log(`\nSaved in ${folder}. Check it yourself: pnpm orbit experiment verify --bundle ${folder}`)
  if (state !== 'as expected') process.exitCode = 1
}

export async function checkExperiment(folder: string | undefined) {
  if (!folder) throw new Error('say which one with --bundle evidence/experiments/<name>')
  const names = await readdir(folder)
  const files = Object.fromEntries(await Promise.all(names.map(async n => [n, await readFile(`${folder}/${n}`, 'utf8')] as const)))
  const rows = await verifyExperiment(files, await signerOf(files))
  for (const r of rows)
    console.log(`${r.verdict === 'verified' ? 'ok ' : 'NO '} ${r.what}${r.verdict === 'verified' ? '' : `: ${r.verdict}`}`)
  const good = rows.filter(r => r.verdict === 'verified').length
  console.log(`${good} of ${rows.length} confirmed`)
  const ours = (JSON.parse(files['experiment.json'] ?? '{"checks":[]}') as ExperimentReport).checks.filter(c => !c.hash)
  if (ours.length) {
    console.log(`\nOnly our word for ${ours.length} more, because Stellar keeps no record of them to look up:`)
    for (const c of ours) console.log(`    ${c.what} (${c.proof})`)
  }
  if (good !== rows.length) process.exitCode = 1
}
