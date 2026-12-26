/**
 * Do our tests notice when the code is wrong? This plants one small mistake at a time in a throw-away copy of our own code
 * and runs the tests that come past it. No keys, no internet, and nothing of yours is touched.
 * Run: pnpm check:mistakes [--only contracts,canary] [--part 2/8] [--out docs/planted-mistakes.md]
 *      pnpm check:mistakes --show 123              (one mistake: what it is, and which test catches it)
 *      pnpm check:mistakes --join folder --out x.md   (puts the .json files of several runs into one table)
 */
import { execFileSync } from 'node:child_process'
import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { makeCopy, removeCopy } from './mistakes/copy.ts'
import { type Mistake, type Result, share } from './mistakes/plant.ts'
import { type RustFile, readRust, runRust } from './mistakes/run-rs.ts'
import { readTypeScript, runTypeScript } from './mistakes/run-ts.ts'
import { joined, type Report, reason, table } from './mistakes/table.ts'
import { typed } from './typed.ts'

/** The contracts, and the packages that count money or keep the proof. */
const USUAL = ['contracts', 'domain', 'market', 'canary', 'evidence']
const { values } = typed({
  options: {
    only: { type: 'string' },
    part: { type: 'string' },
    show: { type: 'string' },
    out: { type: 'string' },
    join: { type: 'string' },
  },
})
const stop = (why: string): never => {
  console.error(why)
  process.exit(2)
}

/** Everything is numbered in the same order each time, so that a number means the same place whatever is left out. */
const packages = readdirSync('packages').filter(p => existsSync(`packages/${p}/src`))
const mistakes: Mistake[] = []
const contracts: RustFile[] = []
for (const file of globSync('contracts/*/src/**/*.rs')
  .map(f => f.replaceAll('\\', '/'))
  .sort()) {
  contracts.push(readRust(file, mistakes.length + 1))
  mistakes.push(...contracts.at(-1)!.mistakes)
}
const typeScript = packages.map(p => {
  const part = readTypeScript(p, mistakes.length + 1)
  mistakes.push(...part.mistakes)
  return part
})

async function run(chosen: Set<number>): Promise<Result[]> {
  makeCopy()
  try {
    const results: Result[] = []
    if (contracts.some(c => c.mistakes.some(m => chosen.has(m.number)))) results.push(...(await runRust(contracts, chosen)))
    for (const part of typeScript) results.push(...(await runTypeScript(part, chosen)))
    return results
  } finally {
    removeCopy()
  }
}

async function show(number: number) {
  const m = mistakes[number - 1] ?? stop(`There are ${mistakes.length} places, numbered from 1.`)
  console.log(`${m.file}:${m.line}  (${m.kind})\n  ${m.source}\n  ${m.change}\n`)
  const [result] = await run(new Set([number]))
  const why = reason(m)
  console.log(
    `\n${result!.verdict}${result!.by ? ` by: ${result!.by}` : ''}${why ? `\n${why.matters ? 'It does matter' : 'It cannot matter'}: ${why.why}` : ''}`,
  )
}

async function some(): Promise<Report> {
  const parts = values.only?.split(',') ?? USUAL
  const unknown = parts.find(p => p !== 'contracts' && !packages.includes(p))
  if (unknown) stop(`There is no package called ${unknown}.`)
  const all = mistakes.filter(m => parts.includes(m.part))
  const chosen = share(all, values.part ?? '1/1') ?? stop('Write the part like this: --part 2/8. The first is 1/8 and the last is 8/8.')
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const changed = git('status', '--porcelain', '--untracked-files=no') ? ', with changes that are not committed' : ''
  return {
    commit: git('rev-parse', '--short', 'HEAD') + changed,
    date: new Date().toISOString().slice(0, 10),
    parts,
    places: Object.fromEntries(parts.map(p => [p, all.filter(m => m.part === p).length])),
    notCovered: [
      ...packages.filter(p => !parts.includes(p)).map(p => `packages/${p}`),
      ...(parts.includes('contracts') ? [] : ['contracts']),
      'apps',
    ],
    results: await run(new Set(chosen.map(m => m.number))),
  }
}
function join(folder: string): Report {
  const files = globSync(`${folder}/**/*.json`)
  if (!files.length) stop(`There are no .json files in ${folder}.`)
  return joined(files.map(f => JSON.parse(readFileSync(f, 'utf8')) as Report))
}

if (values.show) await show(Number(values.show))
else {
  const report = values.join ? join(values.join) : await some()
  const text = values.out?.endsWith('.json') ? JSON.stringify(report) : table(report)
  if (!values.out) console.log(`\n${text}`)
  else {
    mkdirSync(dirname(values.out), { recursive: true })
    writeFileSync(values.out, text)
    console.log(`Written to ${values.out}`)
  }
}
