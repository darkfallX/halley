import { expect, it } from 'vitest'
import { findInRust } from '../src/mistakes/find-rs.ts'
import { findInTypeScript } from '../src/mistakes/find-ts.ts'
import { type Found, number, plant, type Result } from '../src/mistakes/plant.ts'
import { SWITCH } from '../src/mistakes/run-ts.ts'
import { table } from '../src/mistakes/table.ts'

const says = (found: Found[]) => found.map(f => `${f.kind}: ${f.change}`)
/** Runs a small program with every mistake in it, and one of them switched on. */
function answers(code: string, give: string) {
  const found = findInTypeScript(code)
  const { text } = plant(code, found, 1, SWITCH)
  const run = (on: number) => new Function('__on', `${text}\nreturn ${give}`)((n: number) => n === on)
  return [0, ...found.map((_, i) => i + 1)].map(run)
}

it('changes one thing at a time, and nothing while no mistake is on', () => {
  const code = 'let a = 5; if (a < 5 && a > 2) { a = 9 }'
  expect(says(findInTypeScript(code))).toEqual([
    'one more: 5  →  (5 + 1)',
    'check dropped: a < 5 && a > 2  →  false',
    'logic: a < 5 && a > 2  →  ||',
    'edge: a < 5  →  <=',
    'one more: 5  →  (5 + 1)',
    'edge: a > 2  →  >=',
    'one more: 2  →  (2 + 1)',
    'line dropped: a = 9  →  nothing',
    'one more: 9  →  (9 + 1)',
  ])
  expect(answers(code, 'a')).toEqual([5, 6, 5, 9, 9, 9, 5, 5, 5, 5])
})

it('keeps an else with its own if when the line before it is left out', () => {
  const code = 'let a = false, b = 0; if (a) b = 1; else b = 2'
  const dropped = says(findInTypeScript(code)).map(s => s.startsWith('line dropped'))
  expect(answers(code, 'b').filter((_, i) => !i || dropped[i - 1])).toEqual([2, 2, 0])
})

it('leaves words, types and comments alone', () => {
  expect(findInTypeScript("import x from 'x'\ntype A = 1 | 2\nconst b: A = x as 1 // a < b\nconst c = 'a' + b")).toEqual([])
  expect(findInRust('fn f() {\n    let a = "b < c"; // d > e\n}\n#[cfg(test)]\nmod t { fn g() { if a < b {} } }')).toEqual([])
})

it('finds the places in a contract', () => {
  const code = `fn f(env: Env, a: i128, b: i128) {
    if a + 1 > b {
        panic_with_error!(&env, Reason::BadAmount);
    }
    save(&env, a, b);
}`
  expect(says(findInRust(code))).toEqual([
    'sum: a + 1 > b  →  -',
    'edge: a + 1 > b  →  >=',
    'check dropped: a + 1 > b  →  false',
    'other reason: Reason::BadAmount  →  Reason::Overflow',
    'line dropped: save(&env, a, b);  →  nothing',
    'swapped: a, b  →  b, a',
  ])
  const { text } = plant(code, findInRust(code).slice(-2), 5, {
    value: (n, to, original) => `<${n} ${to}|${original}>`,
    statement: (n, original) => `<${n} |${original}>`,
  })
  expect(text).toContain('<5 |save(&env, <6 b|a>, <6 a|b>);>')
})

it('counts what was not noticed, and never hides what is not covered', () => {
  const code = 'if (a < 1) b()'
  const verdicts: Result['verdict'][] = ['caught', 'missed', 'not reached', 'does not compile']
  const results = number('x', 'x.ts', code, findInTypeScript(code), 1).map((m, i) => ({ ...m, verdict: verdicts[i]! }))
  const page = table({ commit: 'abc', date: '2026-12-26', parts: ['x'], notCovered: ['apps'], results })
  expect(page).toContain('| x | 3 | 1 | 0 | 1 | 0 | 1 | 0 | 1 |')
  expect(page).toContain('**Not covered at all**: apps.')
  for (const heading of ['## Missed', '## No test comes there']) expect(page).toContain(heading)
  expect(page).toContain('| x.ts:1 | `a < 1  →  <=` | edge |')
})
