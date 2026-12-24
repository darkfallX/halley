/**
 * Does a new copy of Halley work on a computer that has never seen it? Starts one with nothing remembered, waits while it
 * makes its own test accounts, then does what a visitor does and checks every result. Uses free test money.
 * Run it in a copy that was never started: node apps/cli/src/fresh.ts [--out .data/fresh]
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release } from 'node:os'
import { parseArgs } from 'node:util'
import type { Status } from '@orbit/sdk'

const { values } = parseArgs({ options: { out: { type: 'string', default: '.data/fresh' }, port: { type: 'string', default: '8797' } } })
if (existsSync('.data/db')) throw new Error('this copy was started before, so it is not a fresh one')
await mkdir(values.out, { recursive: true })
const url = `http://127.0.0.1:${values.port}`
const [before, began] = [new Set(await readdir('evidence')), Date.now()]
const passed = (since: number) => Math.round((Date.now() - since) / 1_000)

type Step = { what: string; seconds: number; ok: boolean; said: string[] }
const steps: Step[] = []
async function step(what: string, work: () => Promise<string>) {
  const since = Date.now()
  let [ok, said] = [true, '']
  try {
    said = await work()
  } catch (error) {
    ;[ok, said] = [false, (error as Error).message]
  }
  steps.push({ what, ok, seconds: passed(since), said: said.trim().split('\n').slice(-12) })
  console.log(`${ok ? 'ok    ' : 'FAILED'}  ${what} (${passed(since)} s)${ok ? '' : `\n${said}`}`)
}
const run = (args: string[]) => () =>
  new Promise<string>((done, fail) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, NO_COLOR: '1' } })
    let out = ''
    child.stdout.on('data', chunk => (out += chunk))
    child.stderr.on('data', chunk => (out += chunk))
    child.on('close', code => (code ? fail(new Error(out)) : done(out)))
  })
const orbit = (...args: string[]) => run(['apps/cli/src/orbit.ts', ...args, '--server', url])

const server = spawn(process.execPath, ['apps/api/src/main.ts'], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, PORT: values.port },
})
try {
  await step('The website opens', async () => {
    while (!(await fetch(url).catch(() => null))?.ok) {
      if (server.exitCode !== null || passed(began) > 120) throw new Error('it did not open')
      await new Promise(wait => setTimeout(wait, 250))
    }
    return ''
  })
  await step('It makes its own accounts and pools', async () => {
    for (;;) {
      const status = (await (await fetch(`${url}/v1/status`)).json()) as Status
      if (!status.settingUp && status.readyAccounts) return ''
      if (server.exitCode !== null || passed(began) > 900) throw new Error(`still not ready: ${JSON.stringify(status.settingUp)}`)
      await new Promise(wait => setTimeout(wait, 1_000))
    }
  })
  await step(
    'Two strangers with an empty browser each send a dollar, and see its receipt',
    run(['apps/web/check/visits.ts', '--visits', '2', '--server', url]),
  )
  await step('One lap from the command line', orbit('run'))
  const mine = (await readdir('evidence')).find(name => !before.has(name))
  await step(
    "Its receipt is checked against Stellar's public records",
    run(['apps/cli/src/orbit.ts', 'verify', '--bundle', `evidence/${mine}`]),
  )
  await step('A pool is broken on purpose, with and without Halley', orbit('experiment', '--scenario', 'poor-execution'))
  await step('A dollar goes through a real app, Soroswap', orbit('journey', '--route', 'R03'))
  await step('Every page works with a keyboard, a small screen and both colours', run(['apps/web/check/access.ts', '--server', url]))
} finally {
  server.kill()
}
const ok = steps.every(s => s.ok)
const report = {
  at: new Date().toISOString(),
  computer: `${platform()} ${release()} ${arch()}, ${cpus().length} processors, Node ${process.versions.node}`,
  passed: steps.filter(s => s.ok).length,
  of: steps.length,
  steps,
}
await writeFile(`${values.out}/report.json`, `${JSON.stringify(report, null, 2)}\n`)
console.log(`\n${report.passed} of ${report.of} on ${report.computer}`)
process.exit(ok ? 0 : 1)
