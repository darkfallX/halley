/** One small mistake that a programmer could really make: which part, where, and what stands there instead. */
export type Mistake = {
  number: number
  part: string
  file: string
  line: number
  kind: string
  /** The whole line it is in. It finds the same place again after other lines have moved. */
  source: string
  change: string
}
export type Verdict = 'caught' | 'missed' | 'not reached' | 'never ended' | 'does not compile' | 'not certain'
export type Result = Mistake & { verdict: Verdict; by?: string }

/** `to` is what stands there while the mistake is on. `null` means that the whole statement is left out. */
export type Edit = { start: number; end: number; to: string | null }
export type Found = { kind: string; at: number; change: string; edits: Edit[] }

export const EDGE: Record<string, string> = { '<': '<=', '<=': '<', '>': '>=', '>=': '>' }
export const EQUAL: Record<string, string> = { '===': '!==', '!==': '===', '==': '!=', '!=': '==' }
export const LOGIC: Record<string, string> = { '&&': '||', '||': '&&' }
export const SUM: Record<string, string> = { '+': '-', '-': '+', '*': '/', '/': '*' }
export const kindOf = (operator: string) => (EDGE[operator] ? 'edge' : EQUAL[operator] ? 'equal' : LOGIC[operator] ? 'logic' : 'sum')

const brief = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 120)
export const change = (from: string, to: string) => `${brief(from)}  →  ${brief(to)}`

export function number(part: string, file: string, code: string, found: Found[], first: number): Mistake[] {
  const lines = code.split('\n')
  return found.map(({ kind, at, change }, i) => {
    const line = code.slice(0, at).split('\n').length
    return { number: first + i, part, file, line, kind, source: brief(lines[line - 1]!), change }
  })
}

/** "2/8" is every eighth place, beginning with the second. Null when there is no such part. */
export function share<T>(all: T[], text: string): T[] | null {
  const [part, of] = /^(\d+)\/(\d+)$/.exec(text)?.slice(1).map(Number) ?? [0, 0]
  return part! >= 1 && part! <= of! ? all.filter((_, i) => i % of! === part! - 1) : null
}

export type Switch = {
  value: (number: number, to: string, original: string) => string
  statement: (number: number, original: string) => string
}
export type Mark = { number: number; kind: string; start: number; end: number }

/**
 * One text that holds every mistake, each behind a switch with its number. One build is then enough for all of them.
 * Places can lie inside each other, so the text is put together from the outside in.
 */
export function plant(code: string, found: Found[], first: number, as: Switch) {
  const edits = found.flatMap((f, i) => f.edits.map(e => ({ ...e, kind: f.kind, number: first + i })))
  edits.sort((a, b) => a.start - b.start || b.end - a.end || Number(b.to === null) - Number(a.to === null) || a.number - b.number)
  const marks: Mark[] = []
  let next = 0
  const write = (from: number, to: number, offset: number): string => {
    let out = ''
    let at = from
    while (next < edits.length && edits[next]!.start < to) {
      const { start, end } = edits[next]!
      if (end > to || start < at) throw new Error(`two places cross each other: ${code.slice(start, end)}`)
      out += code.slice(at, start)
      const same: typeof edits = []
      while (edits[next]?.start === start && edits[next]?.end === end) same.push(edits[next++]!)
      const begins = offset + out.length
      let inner = write(start, end, begins)
      for (const e of same.toReversed()) inner = e.to === null ? as.statement(e.number, inner) : as.value(e.number, e.to, inner)
      for (const e of same) marks.push({ number: e.number, kind: e.kind, start: begins, end: begins + inner.length })
      out += inner
      at = end
    }
    return out + code.slice(at, to)
  }
  return { text: write(0, code.length, 0), marks }
}
