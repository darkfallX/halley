import { expect, it } from 'vitest'
import { findInRust } from '../src/mistakes/find-rs.ts'
import { findInTypeScript } from '../src/mistakes/find-ts.ts'
import { type Found, type Mark, number, plant, type Result, share } from '../src/mistakes/plant.ts'
import { blame, start } from '../src/mistakes/run-rs.ts'
import { SWITCH } from '../src/mistakes/run-ts.ts'
import { joined, type Report, table } from '../src/mistakes/table.ts'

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

it('knows where an expression in a contract begins and ends', () => {
  const code = `fn f() {
    let up = n / d + if n % d == 0 { 0 } else { 1 };
    let last = env.storage().get::<_, u64>(&Key::Next).unwrap() - 1;
    let m = Mandate { left: m.left - amount };
    let spent = match all { Some(x) if x <= total => x, _ => stop() };
    let fee = amount - share(amount)?;
    pool.swap(&out, &0);
}`
  const text = plant(code, findInRust(code), 1, { value: (_, to, original) => `<${to}|${original}>`, statement: (_, o) => o }).text
  for (const part of [
    'let up = <n * d + if n % d == 0 { 0 } else { 1 }|<n / d - if n % d == 0 { 0 } else { 1 }|',
    'let last = <env.storage().get::<_, u64>(&Key::Next).unwrap() + 1|',
    'left: <m.left + amount|',
    'if <x < total|<false|x <= total>> =>',
    'let fee = <amount + share(amount)?|amount - share(amount)?>;',
    'pool.swap(<&0|&out>, <&out|<&(0 + 1)|&0>>);',
  ])
    expect(text).toContain(part)
})

it('keeps what a program answers apart from what it says beside it', async () => {
  const halves = `process.stdout.write('{"a"'); setTimeout(() => process.stderr.write('Compiling'), 100)
    setTimeout(() => process.stdout.write(':1}'), 200)`
  expect(await start(process.execPath, ['-e', halves], '.', {})).toEqual({ code: 0, out: '{"a":1}', err: 'Compiling', late: false })
})

it('blames a swap before what it is a part of', () => {
  const marks = new Map<string, Mark[]>([
    [
      'a.rs',
      [
        { number: 1, kind: 'sum', start: 0, end: 90 },
        { number: 2, kind: 'swapped', start: 20, end: 30 },
        { number: 2, kind: 'swapped', start: 40, end: 50 },
        { number: 3, kind: 'one more', start: 60, end: 70 },
      ],
    ],
  ])
  const at = (byte_start: number, byte_end: number) =>
    blame({ file_name: 'a.rs', byte_start, byte_end, is_primary: true, expansion: null }, marks)
  expect([at(5, 8), at(61, 62), at(100, 101)]).toEqual([[2, 2], [3], []])
  marks.set('a.rs', marks.get('a.rs')!.toSpliced(1, 2))
  expect(at(5, 8)).toEqual([1])
})

it('counts what was not noticed, and never hides what is not covered', () => {
  const code = 'if (a < 1) b()'
  const verdicts: Result['verdict'][] = ['caught', 'missed', 'not reached', 'does not compile']
  const results = number('x', 'x.ts', code, findInTypeScript(code), 1).map((m, i) => ({ ...m, verdict: verdicts[i]! }))
  const page = table({ commit: 'abc', date: '2026-12-26', parts: ['x'], places: { x: 4 }, notCovered: ['apps'], results })
  expect(page).toContain('| x | 3 | 1 | 0 | 1 | 0 | 1 | 0 | 1 |')
  expect(page).toContain('3 mistakes planted. 0 of them cannot matter. Of the other 3, our tests noticed 1.')
  expect(page).toContain('**Not covered at all**: apps.')
  for (const heading of ['## Missed', '## No test comes there']) expect(page).toContain(heading)
  expect(page).toContain('| x.ts:1 | `a < 1  →  <=` | `if (a < 1) b()` |')
})

it('never calls a weakness that we know of harmless', () => {
  const file = 'contracts/orbit-registry/src/lib.rs'
  const line = 'env.storage().temporary().extend_ttl(&key, 0, o.expires_ledger - now);'
  const [dropped] = number('contracts', file, line, [{ kind: '', at: 0, change: `${line}  →  nothing`, edits: [] }], 1)
  const results: Result[] = [{ ...dropped!, verdict: 'missed' }]
  const page = table({ commit: 'abc', date: '', parts: ['contracts'], places: { contracts: 1 }, notCovered: [], results })
  expect(page).toContain('| contracts | 1 | 0 | 0 | 1 | 0 |')
  expect(page).toMatch(/## Missed[^#]*A known weakness/)
  expect(page).not.toContain('## Cannot matter')
})

it('says so when only some of the places were tried', () => {
  const all = number('x', 'x.ts', 'a < 1', findInTypeScript('a < 1'), 1).map(m => ({ ...m, verdict: 'caught' as const }))
  const run = (part: string): Report => ({
    commit: 'abc',
    date: '',
    parts: ['x'],
    places: { x: all.length },
    notCovered: [],
    results: share(all, part)!,
  })
  const warning = 'This is not the whole result. Only 1 of 2 places were tried.'
  expect(table(run('1/2'))).toContain(warning)
  expect(table(joined([run('1/2'), run('1/2')]))).toContain(warning)
  expect(table(joined([run('1/2'), run('2/2')]))).not.toContain('not the whole result')
})

it('takes only a part that exists', () => {
  expect([1, 2, 3].map(n => share(['a', 'b', 'c', 'd', 'e'], `${n}/3`))).toEqual([['a', 'd'], ['b', 'e'], ['c']])
  for (const wrong of ['9/8', '0/8', '1/0', '1', '-1/8', 'a/b']) expect(share(['a'], wrong)).toBeNull()
})

it('joins several runs, and still names what none of them covered', () => {
  const [first, second] = number('x', 'x.ts', 'a < 1', findInTypeScript('a < 1'), 1).map(m => ({ ...m, verdict: 'caught' as const }))
  const run = (part: string, notCovered: string[], results: Report['results']) => ({
    commit: 'abc',
    date: '',
    parts: [part],
    places: { [part]: 1 },
    notCovered,
    results,
  })
  const x = run('x', ['packages/y', 'contracts', 'apps'], [second!])
  const rust = run('contracts', ['packages/x', 'packages/y', 'apps'], [first!])
  expect(joined([x, rust])).toEqual({
    commit: 'abc',
    date: '',
    parts: ['x', 'contracts'],
    places: { x: 1, contracts: 1 },
    notCovered: ['packages/y', 'apps'],
    results: [first, second],
  })
  expect(() => joined([x, { ...rust, commit: 'abd' }])).toThrow('one and the same commit')
})
