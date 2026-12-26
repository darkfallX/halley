/**
 * Runs inside the throw-away copy. One worker loads each test file many times, every time with another mistake switched on.
 * The libraries stay loaded, so one mistake takes about a second instead of half a minute.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ViteUserConfig } from 'vitest/config'
import { type CliOptions, createVitest } from 'vitest/node'
import type { Answers, Job } from './run-ts.ts'

const BATCH = 40
const { texts, tests, chosen, folder }: Job = JSON.parse(readFileSync(process.argv[2]!, 'utf8'))
const here = (file: string) => resolve(file).replaceAll('\\', '/').toLowerCase()
const planted = new Map(Object.entries(texts).map(([file, text]) => [here(file), text]))
const options: CliOptions = {
  config: false,
  watch: false,
  globals: true,
  pool: 'threads',
  isolate: false,
  maxWorkers: 1,
  fileParallelism: false,
  fsModuleCache: false, // or planted code would still be there in the next ordinary test run
  reporters: [{}],
  setupFiles: [resolve('apps/cli/src/mistakes/in-worker.ts')],
  testTimeout: 20_000,
  hookTimeout: 60_000,
  env: { PLANTED_FOLDER: folder },
  silent: true,
}
const vite: ViteUserConfig = {
  cacheDir: `${folder}/cache`,
  logLevel: 'silent',
  plugins: [
    {
      name: 'planted-mistakes',
      enforce: 'pre',
      transform: (_code, id) => {
        const text = planted.get(here(id.split('?')[0]!))
        return text ? { code: text, map: null } : null
      },
    },
  ],
}
const vitest = await createVitest(options, vite)
const project = vitest.getRootProject()

/** `on` is the number of the mistake, and 0 for a clean run. */
export type Line = { on: number; test?: string; failed?: boolean; endless?: boolean; passes?: number[]; why?: string }
type Turn = { on: number; file: string; names: string[] | null }
let batch = 0
async function run(turns: Turn[]): Promise<Line[]> {
  writeFileSync(`${folder}/queue.json`, JSON.stringify({ batch: ++batch, turns: turns.map(t => t.on) }))
  writeFileSync(`${folder}/lines`, '')
  await vitest.runTestSpecifications(
    turns.map(t =>
      project.createSpecification(resolve(t.file), t.names ? { testNames: t.names } : undefined, undefined, `${batch}-${t.on}`),
    ),
  )
  return readFileSync(`${folder}/lines`, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
}
const isClean = (lines: Line[]) => lines.some(l => l.on === 0 && l.test) && !lines.some(l => l.on === 0 && l.failed)
const failure = (lines: Line[]) => {
  const bad = lines.find(l => l.on === 0 && l.failed)
  return bad ? `${bad.test}: ${bad.why}` : 'no test ran'
}

/** For each mistake, the tests that come past it. `null` means the whole file, because it is passed while loading. */
const reach = new Map<number, Map<string, string[] | null>>()
for (const file of tests) {
  const lines = await run([{ on: 0, file, names: null }])
  if (!isClean(lines)) {
    console.error(`${file} already fails with nothing planted: ${failure(lines)}`)
    process.exit(1)
  }
  for (const { test, passes } of lines)
    for (const n of passes ?? []) {
      const files = reach.get(n) ?? reach.set(n, new Map()).get(n)!
      if (test === undefined) files.set(file, null)
      else if (files.get(file) !== null) files.set(file, [...(files.get(file) ?? []), test])
    }
}

const answers: Answers = {}
const began = Date.now()
for (const file of tests) {
  const open = chosen.filter(n => !answers[n] && reach.get(n)?.has(file))
  for (let i = 0; i < open.length; i += BATCH) {
    const numbers = open.slice(i, i + BATCH)
    const turns = [...numbers.map(on => ({ on, file, names: reach.get(on)!.get(file)! })), { on: 0, file, names: null }]
    // The last run of a batch has nothing planted. If it fails, a mistake has upset the worker, and nothing counts.
    let lines = await run(turns)
    if (!isClean(lines)) lines = await run(turns)
    for (const n of numbers) {
      const own = lines.filter(l => l.on === n)
      const bad = own.find(l => l.failed)
      if (!isClean(lines)) answers[n] = { verdict: 'not certain' }
      else if (bad) answers[n] = { verdict: bad.endless ? 'never ended' : 'caught', by: bad.test! }
      else if (!own.some(l => l.test)) answers[n] = { verdict: 'caught', by: `${file} does not load` }
    }
    console.log(`  ${file.split('/').at(-1)}: ${i + numbers.length} of ${open.length} tried, ${Math.round((Date.now() - began) / 1_000)} s`)
  }
}
for (const n of chosen) answers[n] ??= { verdict: reach.has(n) ? 'missed' : 'not reached' }
writeFileSync(`${folder}/answers.json`, JSON.stringify(answers))
await vitest.close()
process.exit(0)
