/**
 * What can be seen without internet, in one go. Nothing here is live: it uses a fixed test case, recorded incidents, saved
 * receipts and our contracts on this computer. Run: pnpm demo:offline
 */
import './no-network.ts'
import { spawnSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { type Bundle, verifyBundle } from '@orbit/evidence'
import { ORIGINAL } from '@orbit/setup'

let failed = 0
const title = (text: string) => console.log(`\n--- ${text} ---\n`)
function run(command: string, lines?: number) {
  const { status, stdout, stderr } = spawnSync(command, {
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', NODE_OPTIONS: '--import ./apps/cli/src/no-network.ts' },
  })
  const out = (stdout + stderr).trim().split('\n')
  console.log((lines ? out.slice(0, lines) : out).join('\n'))
  if (status) failed++
}

title('A fixed test case: the same trade at three sizes')
run('node apps/cli/src/orbit.ts capacity --scenario depth-v1 --amounts 1,10000,1000000')
title('A recorded incident: 22 February 2026, from the original ledgers')
run('node apps/cli/src/orbit.ts replay --dataset february', 24)
title('Our contracts on this computer: a trade that is refused, and a treasury that waits for the dollar')
if (spawnSync('cargo --version', { shell: true }).status) console.log('Left out: this needs Rust, which is not on this computer.')
else if (spawnSync('cargo fetch --offline --locked', { shell: true }).status)
  console.log('Left out: the Rust libraries are not on this computer yet. Get them once with: cargo fetch')
else run('cargo test --offline --quiet -p contract-tests')
title('Saved receipts: is any of them changed since it was signed?')
const { evidenceKey } = JSON.parse(await readFile(ORIGINAL, 'utf8')) as { evidenceKey: string }
let good = 0
const sealed = (await readdir('evidence', { recursive: true, withFileTypes: true }))
  .filter(e => e.name === 'manifest.json')
  .map(e => e.parentPath)
for (const folder of sealed) {
  const files = (await readdir(folder, { withFileTypes: true })).filter(e => e.isFile())
  const bundle: Bundle = Object.fromEntries(
    await Promise.all(files.map(async f => [f.name, await readFile(`${folder}/${f.name}`, 'utf8')] as const)),
  )
  const bad = Object.entries(verifyBundle(bundle, evidenceKey)).filter(([, v]) => v !== 'verified')
  if (!bad.length) good++
  else {
    failed++
    console.log(`WRONG   ${folder}: ${bad.map(([f, v]) => `${f} ${v}`).join(', ')}`)
  }
}
if (!good) failed++
console.log(`${good} receipts are exactly as they were signed. Whether Stellar agrees with them needs the internet: pnpm check`)
console.log(failed ? `\n${failed} part(s) did not work.` : '\nAll of it worked without the internet. For the live dollar, run: pnpm start')
if (failed) process.exitCode = 1
