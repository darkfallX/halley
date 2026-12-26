/**
 * Do the papers match the program? Checks the files a stranger needs, every link, path and command our guides name, that
 * real money is off, and that nothing private is in the repository. It does not run the tests: that is `pnpm check`.
 * Run: pnpm release:check
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readCampaign } from '@orbit/canary'

const faults: string[] = []
let looked = 0
const must = (ok: unknown, fault: string) => {
  looked++
  if (!ok) faults.push(fault)
}
const git = (args: string[]) => spawnSync('git', args, { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean)
const tracked = git(['ls-files'])
const has = (path: string) => tracked.includes(path) || tracked.some(t => t.startsWith(`${path.replace(/\/$/, '')}/`))
const { scripts } = JSON.parse(await readFile('package.json', 'utf8')) as { scripts: Record<string, string> }
const usage = await readFile('apps/cli/src/orbit.ts', 'utf8')

for (const file of ['README.md', 'LICENSE', '.env.example', 'Dockerfile', 'pnpm-lock.yaml', 'Cargo.lock'])
  must(has(file), `${file} is missing`)
must(!tracked.some(t => t.startsWith('.data/') || /(^|\/)\.env$/.test(t)), 'keys, settings or a database are in the repository')
must(!git(['status', '--porcelain']).length, 'there are changes that were not committed')

/** GitHub's own rule for the address of a heading. */
const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replaceAll(' ', '-')
const guides = tracked.filter(t => t.endsWith('.md'))
const texts = new Map(await Promise.all(guides.map(async g => [g, await readFile(g, 'utf8')] as const)))
for (const [guide, text] of texts) {
  for (const [, link] of text.matchAll(/\]\((?!https?:)([^)\s]+)\)/g)) {
    const [path, hash] = link!.split('#') as [string, string?]
    const target = path ? join(dirname(guide), path).replaceAll('\\', '/') : guide
    must(has(target), `${guide} links to ${link}, which is not in the repository`)
    if (hash)
      must(
        [...(texts.get(target) ?? '').matchAll(/^#+ (.+)$/gm)].some(([, h]) => anchor(h!) === hash),
        `${guide} links to ${link}, and there is no such heading`,
      )
  }
  for (const [command, name] of text.matchAll(/pnpm (?:-s |run )?([a-z][\w:-]*)[^`\n]*/g)) {
    if (['install', 'licenses', 'audit'].includes(name!)) continue
    must(scripts[name!], `${guide} says "pnpm ${name}", which does not exist`)
    const verb = /^pnpm orbit ([a-z]+)/.exec(command)?.[1]
    if (verb) must(usage.includes(`positionals[0] === '${verb}'`), `${guide} says "pnpm orbit ${verb}", which does not exist`)
  }
  // Half a hash cannot be looked up, so it proves nothing.
  for (const [cut] of text.matchAll(/`[0-9a-f]{6,63}(\.{3}|…)`/g)) must(false, `${guide} shows ${cut}, which nobody can look up`)
  for (const [, file] of text.matchAll(/node (apps\/[\w/.-]+\.ts)/g)) must(has(file!), `${guide} says "node ${file}", which does not exist`)
}

const words = ['test network', 'real network, watched', 'real network, worked out', 'this computer', 'not done']
let [rows, undone] = [0, 0]
for (const line of texts.get('docs/what-works.md')?.split('\n') ?? []) {
  const cells = line.split('|').map(c => c.trim())
  if (cells.length !== 7 || cells[1]!.match(/^(-+|Part|Trip|Who|Where)$/)) continue
  rows++
  must(words.includes(cells[2]!), `what-works.md: "${cells[1]}" has no known word for how far it got`)
  if (cells[2] === 'not done') undone++
  for (const cell of [cells[3]!, cells[5]!])
    must(has(cell.replaceAll('`', '')), `what-works.md: "${cells[1]}" names ${cell}, which is not in the repository`)
}
must(rows > 30, 'what-works.md has lost most of its rows')

const money = readCampaign(JSON.parse(await readFile('config/mainnet/real-money.json', 'utf8')))
must(money.campaign.enabled === false, 'real money is switched on')

const checks = existsSync('docs/checks.md') ? await readFile('docs/checks.md', 'utf8') : ''
const made = /at commit `(\w+)`(, with changes)?/.exec(checks)
must(
  made && !made[2] && !/\*\*FAILED\*\*|\| cannot tell \|/.test(checks),
  'docs/checks.md is missing, failed, or was made with changes that were not committed',
)
const since = made ? git(['diff', '--name-only', made[1]!, 'HEAD', '--', 'apps', 'packages', 'contracts', 'pnpm-lock.yaml']) : []

for (const fault of faults) console.log(`FIX   ${fault}`)
console.log(`${looked - faults.length} of ${looked} hold. ${rows} rows in what-works.md, ${undone} of them "not done".`)
if (since.length)
  console.log(`Note: ${since.length} program files changed since docs/checks.md was made. Run: pnpm check --out docs/checks.md`)
process.exitCode = faults.length ? 1 : 0
