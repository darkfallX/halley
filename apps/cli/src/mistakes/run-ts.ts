import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { bareSettings, COPY, HOME, noInternet } from './copy.ts'
import { findInTypeScript } from './find-ts.ts'
import { type Mistake, number, plant, type Result, type Switch } from './plant.ts'

/** Tests of another package that also look closely at this one. */
const ALSO: Record<string, string[]> = { domain: ['market'] }
/** The outer brackets keep an `else` that comes after it with its own `if`. */
export const SWITCH: Switch = {
  value: (n, to, original) => `(__on(${n}) ? ${to} : ${original})`,
  statement: (n, original) => `{ if (!__on(${n})) { ${original} } }`,
}
export type TypeScriptPart = { part: string; mistakes: Mistake[]; texts: Record<string, string> }

export function readTypeScript(part: string, first: number): TypeScriptPart {
  const mistakes: Mistake[] = []
  const texts: Record<string, string> = {}
  for (const name of readdirSync(`packages/${part}/src`, { recursive: true, encoding: 'utf8' }).sort()) {
    if (!name.endsWith('.ts')) continue
    const file = `packages/${part}/src/${name.replaceAll('\\', '/')}`
    const code = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
    const found = findInTypeScript(code)
    const from = first + mistakes.length
    mistakes.push(...number(part, file, code, found, from))
    texts[file] = plant(code, found, from, SWITCH).text
  }
  return { part, mistakes, texts }
}
const testsOf = (part: string) =>
  [part, ...(ALSO[part] ?? [])]
    .map(p => `packages/${p}/test`)
    .filter(folder => existsSync(folder))
    .flatMap(folder => readdirSync(folder).flatMap(f => (f.endsWith('.test.ts') ? [`${folder}/${f}`] : [])))

/** What the program in `test-ts.ts` is told, and what it writes down. */
export type Job = { texts: Record<string, string>; tests: string[]; chosen: number[]; folder: string }
export type Answers = Record<number, Pick<Result, 'verdict' | 'by'>>

export async function runTypeScript({ part, mistakes, texts }: TypeScriptPart, chosen: Set<number>): Promise<Result[]> {
  const mine = mistakes.filter(m => chosen.has(m.number))
  if (!mine.length) return []
  const folder = `${HOME}/tmp`
  const job: Job = { texts, tests: testsOf(part), chosen: mine.map(m => m.number), folder }
  if (!job.tests.length) return mine.map(m => ({ ...m, verdict: 'not reached' }))
  writeFileSync(`${folder}/job.json`, JSON.stringify(job))
  console.log(`packages/${part}: ${mine.length} mistakes, ${job.tests.length} test file(s)`)
  const code = await new Promise(done =>
    spawn(process.execPath, ['apps/cli/src/mistakes/test-ts.ts', `${folder}/job.json`], {
      cwd: COPY,
      env: bareSettings(noInternet()),
      stdio: ['ignore', 'inherit', 'inherit'],
    }).on('close', done),
  )
  if (code !== 0) throw new Error(`the tests of packages/${part} could not be used, see above`)
  const answers: Answers = JSON.parse(readFileSync(`${folder}/answers.json`, 'utf8'))
  return mine.map(m => ({ ...m, ...answers[m.number]! }))
}
