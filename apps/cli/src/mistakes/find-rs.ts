import { change, EDGE, EQUAL, type Found, kindOf, LOGIC, SUM } from './plant.ts'

/*
 * There is no Rust parser here, so this reads the text itself. That works because our contracts always have the layout that
 * `cargo fmt` gives them. A place that turns out not to compile is left out later, and counted.
 */
const OPEN = '([{'
const CLOSE = ')]}'

/** The same text with comments, words in quotes and types like `::<_, u32>` blanked out, so that nothing in them is taken for code. */
const codeOnly = (text: string) =>
  text
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length))
    .replace(/"(?:[^"\\]|\\.)*"/g, m => `"${'_'.repeat(m.length - 2)}"`)
    .replace(/::<[^<>()]*>/g, m => `::${'_'.repeat(m.length - 2)}`)

/** The first place from `from` on, outside any brackets, where `stop` says yes. */
function outside(text: string, from: number, stop: (at: number) => boolean): number {
  let depth = 0
  for (let i = from; i < text.length; i++) {
    if (depth === 0 && stop(i)) return i
    if (OPEN.includes(text[i]!)) depth++
    else if (CLOSE.includes(text[i]!) && --depth < 0) return i
  }
  return text.length
}

/** The body of every function. The tests at the end of a file are left out. */
function bodies(text: string) {
  const code = text.split('#[cfg(test)]')[0]!
  return [...code.matchAll(/\bfn\s+\w+/g)].flatMap(m => {
    const open = outside(code, m.index, i => code[i] === '{' || code[i] === ';')
    return code[open] === '{' ? [{ from: open + 1, to: outside(code, open + 1, () => false) }] : []
  })
}

const BEFORE = [' = ', ' += ', ' -= ', ': ', 'return ', 'if ', 'match ', '=> ', '| ']
const AFTER = [' {', ' => ']
/** From an operator outwards to both ends of the expression it stands in. */
function around(text: string, at: number, length: number, logic: boolean): [number, number] {
  const before = logic ? BEFORE : [...BEFORE, '&& ', '|| ']
  const after = logic ? AFTER : [...AFTER, ' && ', ' || ', '\n']
  let start = at
  for (let depth = 0; start > 0; start--) {
    const c = text[start - 1]!
    if (CLOSE.includes(c)) depth++
    else if (OPEN.includes(c)) {
      if (depth-- === 0) break
    } else if (
      depth === 0 &&
      (c === ',' || c === ';' || before.some(w => text.endsWith(w, start) && !(w === '| ' && text[start - 3] === '|')))
    )
      break
  }
  const right = at + length
  const end = outside(text, right, i => {
    const side = text.slice(right, i)
    // In `a + if b { 1 } else { 0 }` the expression goes on after the bracket.
    const goesOn = text.startsWith(' {', i) && /\bif /.test(side)
    return ',;'.includes(text[i]!) || (!!side.trim() && !goesOn && after.some(w => text.startsWith(w, i)))
  })
  const whole = text.slice(start, end)
  return [start + whole.length - whole.trimStart().length, end - whole.length + whole.trimEnd().length]
}

/** Every place in a contract where one small mistake can be planted. */
export function findInRust(code: string): Found[] {
  const text = codeOnly(code)
  const found: Found[] = []
  const value = (kind: string, start: number, end: number, to: string, says = change(code.slice(start, end), to)) =>
    found.push({ kind, at: start, change: says, edits: [{ start, end, to }] })

  for (const { from, to } of bodies(text)) {
    const each = (pattern: RegExp, use: (at: number, match: string) => void) => {
      for (const m of text.slice(from, to).matchAll(pattern)) use(from + m.index, m[0])
    }
    each(/(?<=\s)(<=|>=|==|!=|&&|\|\||[<>+*/-])(?=\s)/g, (at, op) => {
      const other = EDGE[op] ?? EQUAL[op] ?? LOGIC[op] ?? SUM[op]!
      const [start, end] = around(text, at, op.length, op in LOGIC)
      const [left, right] = [code.slice(start, at), code.slice(at + op.length, end)]
      if (left.trim() && right.trim()) value(kindOf(op), start, end, left + other + right, change(left + op + right, other))
    })
    each(/(?<=\bif )(?!let\b)/g, at => {
      const end = outside(text, at, i => text[i] === '{' || text.startsWith(' => ', i))
      value('check dropped', at, at + text.slice(at, end).trimEnd().length, 'false')
    })
    each(/\b(Reason|No)::\w+(?!\w*\s*=>)/g, (at, reason) => {
      const [usual, other] = reason.startsWith('No') ? ['No::BadLimits', 'No::NobodySigned'] : ['Reason::Overflow', 'Reason::NotAuthorized']
      value('other reason', at, at + reason.length, reason === usual ? other : usual)
    })
    // Beside a comparison this would be the same mistake as moving the edge.
    each(/(?<![\w.]|[<>]=? )&?\d[\d_]*(?![\w.]| [<>])/g, (at, n) =>
      // The `&` has to stay outside, or Rust says that the new number is gone before it is used.
      value('one more', at, at + n.length, n.startsWith('&') ? `&(${n.slice(1)} + 1)` : `(${n} + 1)`),
    )
    each(/\b(true|false)\b/g, (at, was) => value('true or false', at, at + was.length, String(was === 'false')))
    each(/(?<=(^|[{};])\s*\n\s*)(?!(let|return|if|match|for|while|loop|panic_with_error|Ok|Err|Some|None)\b)[A-Za-z*]/g, at => {
      const end = outside(text, at, i => text[i] === ';') + 1
      if (text[end - 1] !== ';') return
      found.push({ kind: 'line dropped', at, change: change(code.slice(at, end), 'nothing'), edits: [{ start: at, end, to: null }] })
    })
    each(
      /(?<=[\w)]\((?:&?env(?:\.clone\(\))?, )?)(?!&?env\b)([&*]?[\w.]+(?:\.clone\(\))?), ([&*]?[\w.]+(?:\.clone\(\))?)(?=[,)])/g,
      (at, both) => {
        const [a, b] = both.split(', ') as [string, string]
        if (a === b) return
        const second = at + a.length + 2
        const edits = [
          { start: at, end: at + a.length, to: b },
          { start: second, end: second + b.length, to: a },
        ]
        found.push({ kind: 'swapped', at, change: change(both, `${b}, ${a}`), edits })
      },
    )
  }
  return found.sort((a, b) => a.at - b.at)
}
