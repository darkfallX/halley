import { readFileSync } from 'node:fs'
import type { Mistake, Result, Verdict } from './plant.ts'

/** `matters` is for the few that do matter, although no test can notice them. Those stay in the list of what was missed. */
type Reason = { file: string; source: string; change: string; why: string; matters?: true }
const REASONS: Reason[] = JSON.parse(readFileSync(new URL('reasons.json', import.meta.url), 'utf8'))
/** Why no test notices this one. Found again by its text, so it survives when lines move. */
export const reason = (m: Mistake) => REASONS.find(r => r.file === m.file && r.source === m.source && r.change === m.change)

/** `places` counts everything that can be planted in each part, so that a run of only some of it cannot look like all of it. */
export type Report = {
  commit: string
  date: string
  parts: string[]
  places: Record<string, number>
  notCovered: string[]
  results: Result[]
}

/** Several runs as one, for example the eight parts of one, or one run for each package. */
export function joined(reports: Report[]): Report {
  if (new Set(reports.map(r => r.commit)).size !== 1) throw new Error('These runs are not from one and the same commit.')
  const parts = [...new Set(reports.flatMap(r => r.parts))]
  const left = [...new Set(reports.flatMap(r => r.notCovered))].filter(name => !parts.includes(name.replace('packages/', '')))
  const results = new Map(reports.flatMap(r => r.results).map(r => [r.number, r]))
  const places = Object.assign({}, ...reports.map(r => r.places))
  return { ...reports[0]!, parts, places, notCovered: left, results: [...results.values()].sort((a, b) => a.number - b.number) }
}

const cell = (text: string) => text.replaceAll('|', '\\|')
/** Two marks on each side, because the code itself may contain one. */
const codeCell = (text: string) => (text.includes('`') ? `\`\` ${cell(text)} \`\`` : `\`${cell(text)}\``)
const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`
const place = (r: Result) => `${r.file}:${r.line}`

export function table({ commit, date, parts, places, notCovered, results }: Report): string {
  const harmless = (r: Result) => (r.verdict === 'missed' || r.verdict === 'not reached') && !!reason(r) && !reason(r)!.matters
  const count = (list: Result[], verdict: Verdict) => list.filter(r => r.verdict === verdict && !harmless(r)).length
  const line = (name: string, list: Result[]) => {
    const numbers = [
      count(list, 'caught'),
      count(list, 'never ended'),
      count(list, 'missed'),
      list.filter(harmless).length,
      count(list, 'not reached'),
      count(list, 'not certain'),
    ]
    return row([name, list.length - count(list, 'does not compile'), ...numbers, count(list, 'does not compile')])
  }
  const planted = results.length - count(results, 'does not compile')
  const free = results.filter(harmless).length
  const [tried, all] = [results.length, parts.reduce((sum, p) => sum + places[p]!, 0)]
  const noticed = count(results, 'caught') + count(results, 'never ended')
  const list = (rows: Result[], last: (r: Result) => string) => [
    row(['Where', 'What was changed', rows.every(harmless) ? 'Why it cannot matter' : 'The line it is in']),
    row(['---', '---', '---']),
    ...rows.map(r => row([place(r), codeCell(r.change), last(r)])),
  ]
  const section = (title: string, says: string, rows: Result[], last: (r: Result) => string) =>
    rows.length ? [`## ${title}`, '', says, '', ...list(rows, last), ''] : []

  return `${[
    '# Planted mistakes',
    '',
    `Do our tests notice when the code is wrong? \`pnpm check:mistakes\` plants one small mistake at a time in a throw-away copy of our`,
    `own code, for example \`<\` instead of \`<=\`, or one line left out. Then it runs the tests that come past that line.`,
    `This page was written by that command on ${date}, from commit ${commit}.`,
    '',
    ...(tried < all ? [`**This is not the whole result. Only ${tried} of ${all} places were tried.**`, ''] : []),
    `**${planted} mistakes planted. ${free} of them cannot matter. Of the other ${planted - free}, our tests noticed ${noticed}.**`,
    '',
    row(['Part', 'Planted', 'Caught', 'Never ended', 'Missed', 'Cannot matter', 'No test comes there', 'Not certain', 'Rust refused']),
    row(['---', ...Array(8).fill('---:')]),
    ...parts.map(p =>
      line(
        p,
        results.filter(r => r.part === p),
      ),
    ),
    ...(parts.length > 1 ? [line('**All**', results)] : []),
    '',
    '- **Never ended**: the mistake made the code run on for ever. A time limit noticed it.',
    '- **Cannot matter**: no test noticed it, and none could. We looked at each one, and our reasons are below.',
    '- **Rust refused**: this mistake does not compile, for example two arguments of different types swapped. It is not counted as planted.',
    `- **Not covered at all**: ${notCovered.join(', ')}.`,
    '- Many of our tests were written after this command had shown us what was missing. So this is not how good they were before.',
    '',
    ...section(
      'Missed',
      'No test notices these.',
      results.filter(r => r.verdict === 'missed' && !harmless(r)),
      r => [codeCell(r.source), ...(reason(r) ? [cell(reason(r)!.why)] : [])].join(' '),
    ),
    ...section(
      'No test comes there',
      'These lines are never run by the tests of their own package.',
      results.filter(r => r.verdict === 'not reached' && !harmless(r)),
      r => codeCell(r.source),
    ),
    ...section(
      'Not certain',
      'The clean run after these failed too, so the answer does not count.',
      results.filter(r => r.verdict === 'not certain'),
      r => codeCell(r.source),
    ),
    ...section('Cannot matter', 'No test noticed these either, for the reason given.', results.filter(harmless), r => cell(reason(r)!.why)),
  ]
    .join('\n')
    .trimEnd()}\n`
}
