import { readFileSync } from 'node:fs'
import type { Mistake, Result, Verdict } from './plant.ts'

type Reason = { file: string; source: string; change: string; why: string }
const REASONS: Reason[] = JSON.parse(readFileSync(new URL('cannot-matter.json', import.meta.url), 'utf8'))
/** Why nobody could ever notice this one. Found again by its text, so it survives when lines move. */
export const reason = (m: Mistake) => REASONS.find(r => r.file === m.file && r.source === m.source && r.change === m.change)?.why

export type Report = { commit: string; date: string; parts: string[]; notCovered: string[]; results: Result[] }

const cell = (text: string) => text.replaceAll('|', '\\|')
/** Two marks on each side, because the code itself may contain one. */
const codeCell = (text: string) => (text.includes('`') ? `\`\` ${cell(text)} \`\`` : `\`${cell(text)}\``)
const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`
const place = (r: Result) => `${r.file}:${r.line}`

export function table({ commit, date, parts, notCovered, results }: Report): string {
  const harmless = (r: Result) => (r.verdict === 'missed' || r.verdict === 'not reached') && !!reason(r)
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
  const list = (rows: Result[], last: (r: Result) => string) => [
    row(['Where', 'What was changed', '']),
    row(['---', '---', '---']),
    ...rows.map(r => row([place(r), codeCell(r.change), cell(last(r))])),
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
    '- **Never ended**: the mistake made the code run on for ever. The time limit of the test noticed it.',
    '- **Cannot matter**: no test noticed it, and none could. The reasons are below.',
    '- **Rust refused**: this mistake does not compile, for example two arguments of different types swapped. It is not counted as planted.',
    `- **Not covered at all**: ${notCovered.join(', ')}.`,
    '',
    ...section(
      'Missed',
      'No test notices these.',
      results.filter(r => r.verdict === 'missed' && !harmless(r)),
      r => r.kind,
    ),
    ...section(
      'No test comes there',
      'These lines are never run by the tests of their own package.',
      results.filter(r => r.verdict === 'not reached' && !harmless(r)),
      r => r.kind,
    ),
    ...section(
      'Not certain',
      'The clean run after these failed too, so the answer does not count.',
      results.filter(r => r.verdict === 'not certain'),
      r => r.kind,
    ),
    ...section('Cannot matter', 'No test noticed these either, for the reason given.', results.filter(harmless), r => reason(r)!),
  ]
    .join('\n')
    .trimEnd()}\n`
}
