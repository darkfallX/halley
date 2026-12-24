import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { digest } from '@orbit/domain'
import type { Network } from './campaign.ts'
import { type Plan, planDigest } from './payment.ts'

/**
 * Each word means one thing. `reserved`: allowed, and its worst loss is set aside. `signed`: it could be sent. `submitted`:
 * we may have sent it. `confirmed`: Stellar has it. `reconciled`: every coin is accounted for. `failed`: Stellar ran it and
 * undid it, so only the fee is gone. `expired`: proven never to have happened.
 */
export type State = 'reserved' | 'signed' | 'submitted' | 'confirmed' | 'reconciled' | 'failed' | 'expired'
const NEXT: Record<State, State[]> = {
  reserved: ['signed', 'expired'],
  signed: ['submitted', 'expired'],
  submitted: ['confirmed', 'failed', 'expired'],
  confirmed: ['reconciled'],
  reconciled: [],
  failed: [],
  expired: [],
}
export type Entry =
  | { type: 'lap'; lap: string; plan: Plan; kind: 'one lap' | 'repeating' }
  | {
      type: 'moved'
      lap: string
      to: Exclude<State, 'reserved'>
      hash?: string
      bytes?: string
      ledger?: number
      feePaid?: string
      returned?: string
    }
  | { type: 'stopped'; why: string }
  | { type: 'released'; by: string }
type Line = { n: number; at: number; before: string; entry: Entry }

export type Lap = {
  id: string
  plan: Plan
  kind: 'one lap' | 'repeating'
  state: State
  at: number
  changedAt: number
  hash: string | null
  bytes: string | null
  ledger: number | null
  feePaid: bigint
  returned: bigint | null
}
export type Totals = { open: number; exposure: bigint; dayTurnover: bigint; dayLoss: bigint; totalLoss: bigint; dayFees: bigint }

const DAY = 86_400_000
export const isOpen = (lap: Lap) => !['reconciled', 'failed', 'expired'].includes(lap.state)
const isLoss = (lap: Lap) => {
  const [amount, floor] = [BigInt(lap.plan.amount), BigInt(lap.plan.floor)]
  if (isOpen(lap)) return amount - floor // until we know better, it is the worst that was allowed
  return lap.state === 'reconciled' && lap.returned! < amount ? amount - lap.returned! : 0n
}

/**
 * The only memory of what was spent. Lines are only ever added, and each one carries the fingerprint of the line before it,
 * so an edited or missing line is noticed. One program at a time may check and write.
 */
export class Books {
  readonly file: string
  /** While a file with this name exists, nothing is signed or sent. Anybody at the computer can make one, even if nothing else works. */
  readonly stopFile: string
  constructor(file: string) {
    this.file = file
    this.stopFile = join(dirname(file), 'STOP')
    mkdirSync(dirname(file), { recursive: true })
  }

  #lines(): { lines: Line[]; last: string; marks: Set<string> } {
    let text = ''
    try {
      text = readFileSync(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (text && !text.endsWith('\n')) throw new Error('the books end in the middle of a line')
    let last = ''
    const marks = new Set(['new'])
    const lines = text
      .split('\n')
      .slice(0, -1)
      .map((raw, i) => {
        const line = JSON.parse(raw) as Line
        if (line.n !== i || line.before !== last) throw new Error(`the books have been changed at line ${i + 1}`)
        last = digest('canary/books', line)
        marks.add(last)
        return line
      })
    return { lines, last, marks }
  }

  read(): { laps: Lap[]; stopped: string | null; newest: number; last: string; marks: Set<string> } {
    const { lines, last, marks } = this.#lines()
    const laps = new Map<string, Lap>()
    let stopped: string | null = null
    const byHand = existsSync(this.stopFile) ? `the file ${this.stopFile} is there` : null
    for (const { at, entry } of lines) {
      if (entry.type === 'stopped') stopped ??= entry.why
      else if (entry.type === 'released') stopped = null
      else if (entry.type === 'lap') {
        if (laps.has(entry.lap) || planDigest(entry.plan) !== entry.lap)
          throw new Error('the books hold a lap that does not match its plan')
        laps.set(entry.lap, {
          id: entry.lap,
          plan: entry.plan,
          kind: entry.kind,
          state: 'reserved',
          at,
          changedAt: at,
          hash: null,
          bytes: null,
          ledger: null,
          feePaid: 0n,
          returned: null,
        })
      } else {
        const lap = laps.get(entry.lap)
        if (!lap || !NEXT[lap.state].includes(entry.to)) throw new Error(`a lap cannot go from ${lap?.state ?? 'nothing'} to ${entry.to}`)
        lap.state = entry.to
        lap.changedAt = at
        lap.hash = entry.hash ?? lap.hash
        lap.bytes = entry.bytes ?? lap.bytes
        lap.ledger = entry.ledger ?? lap.ledger
        if (entry.feePaid) lap.feePaid = BigInt(entry.feePaid)
        if (entry.returned) lap.returned = BigInt(entry.returned)
      }
    }
    return { laps: [...laps.values()], stopped: byHand ?? stopped, newest: lines.at(-1)?.at ?? 0, last: last || 'new', marks }
  }

  /** `decide` sees the books as they are and returns what to write. Nobody else can write in between. */
  write(now: number, decide: (books: ReturnType<Books['read']>) => Entry): Entry {
    const lock = `${this.file}.lock`
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      throw new Error(`another program is writing in the books. If none is running, look at them and then delete ${lock}`)
    }
    try {
      const books = this.read()
      const entry = decide(books)
      const { lines, last } = this.#lines()
      if (entry.type === 'moved') {
        const lap = books.laps.find(l => l.id === entry.lap)
        if (!lap || !NEXT[lap.state].includes(entry.to)) throw new Error(`a lap cannot go from ${lap?.state ?? 'nothing'} to ${entry.to}`)
      }
      const line: Line = { n: lines.length, at: Math.max(now, books.newest), before: last, entry }
      appendFileSync(this.file, `${JSON.stringify(line)}\n`, { flush: true })
      return entry
    } finally {
      rmSync(lock, { force: true })
    }
  }

  move(
    now: number,
    lap: string,
    to: Exclude<State, 'reserved'>,
    more: Omit<Extract<Entry, { type: 'moved' }>, 'type' | 'lap' | 'to'> = {},
  ) {
    this.write(now, () => ({ type: 'moved', lap, to, ...more }))
  }
  /** Ends all new laps until a person has looked. Laps that are already out are still followed home. */
  stop(now: number, why: string) {
    this.write(now, () => ({ type: 'stopped', why }))
  }
  release(now: number, by: string) {
    this.write(now, ({ laps }) => {
      if (laps.some(isOpen)) throw new Error('a lap is still open. Follow it home first')
      return { type: 'released', by }
    })
  }
}

/** Counts every lap in the books, whoever paid. Gains never make up for losses, and a new key or a top-up erases nothing. */
export function totals(laps: Lap[], network: Network, now: number): Totals {
  const sum = (list: Lap[], of: (l: Lap) => bigint) => list.reduce((all, l) => all + of(l), 0n)
  const mine = laps.filter(l => l.plan.network === network && l.state !== 'expired')
  const open = mine.filter(isOpen)
  const today = mine.filter(l => isOpen(l) || l.changedAt > now - DAY)
  return {
    open: open.length,
    exposure: sum(open, l => BigInt(l.plan.amount)),
    dayTurnover: sum(today, l => BigInt(l.plan.amount)),
    dayLoss: sum(today, isLoss),
    totalLoss: sum(mine, isLoss),
    dayFees: sum(today, l => (isOpen(l) ? BigInt(l.plan.maxFee) : l.feePaid)),
  }
}
