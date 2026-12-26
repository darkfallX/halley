import { readFile } from 'node:fs/promises'
import { digest, parseUnits } from '@orbit/domain'
import type { Asset } from '@stellar/stellar-sdk'
import { ARCHIVE, type Closed, download, openLedger, openMany } from './archive.ts'
import type { Dataset, Fact, Sealed, Stable } from './facts.ts'
import { August, BLND, December, February, MARKS, type Reading, USDC, USTRY } from './read.ts'

const HORIZON = 'https://horizon.stellar.org'
const REFLECTOR_POSTS_FROM = 'GC2M2UTZ57GSENZBTPMLPB6QSAL2USIPHMXSUCT2I3V24GYWF3EI6RFA'
/** The accounts behind the losses after 04:44 UTC on 25 August. Their own transactions lead us to the right ledgers. */
const AUGUST_ACCOUNTS = [
  'GCENJ4XBLXCPENO7HOIKD2DBAOBUOFZWS2DRHMCCDKC3PQYNSSGHWYHC',
  'GA5GLFGVHYWDDPGL2WUF3PNGFQML6MWZQWL46NAU4L52GSDMJJD725DM',
  'GCGUW2BV5R5DUFGF5RQLV2M3VJPLOVOLBQFCNVEJRYFVH2IMLN7NHMGD',
]

type Range = { from: number; to: number }
type Spec = {
  title: string
  every: Range[]
  picked?: { why: string; find: () => Promise<number[]> }
  /** Every trade in a range where we do not hold every ledger, from Stellar's own API. */
  trades?: Range & { asset: Asset }
  notes: string[]
  /** Ledgers that are always checked. */
  anchors: number[]
  /** A transaction that matters to this record always contains one of these. */
  marks: Uint8Array[]
  reader: (start: number) => { read: (c: Closed) => Reading }
}
const COMMON = [
  "The network's fingerprint proves each trade. Contract storage, such as feed prices and pool balances, is not covered by it, so there we rely on the archive.",
  'We looked for the time of the first public statement and did not find it, so nothing is compared with it.',
]
export const SPECS = {
  february: {
    title: 'The false USTRY price and the YieldBlox pool, 22 February 2026',
    every: [{ from: 61_340_140, to: 61_340_560 }],
    notes: [
      ...COMMON,
      'Offers that were open the whole time and never touched leave no record, so we cannot see them. A better one than the best we list would have been traded first.',
      'Only direct offers between USTRY and USDC are followed, not routes through other coins.',
    ],
    anchors: [61_340_261, 61_340_263, 61_340_274, 61_340_315, 61_340_367, 61_340_371, 61_340_384, 61_340_408],
    marks: MARKS.february,
    reader: start => new February(start),
  },
  'february-ordinary': {
    title: 'USTRY for about a day before and after, for comparison',
    every: [],
    picked: {
      why: 'every ledger where Reflector posted prices',
      find: () => ledgersOf([REFLECTOR_POSTS_FROM], { from: 61_324_000, to: 61_356_000 }),
    },
    trades: { asset: USTRY, from: 61_324_000, to: 61_356_000 },
    notes: ['Holds feed prices and trades only. There is no order book here, so the dollar lap cannot be judged.'],
    anchors: [61_340_315],
    marks: MARKS.february,
    reader: start => new February(start),
  },
  august: {
    title: 'The Comet BLND/USDC pool, 25 August 2026',
    every: [{ from: 64_112_220, to: 64_112_880 }],
    picked: {
      why: 'every later ledger that day with a transaction from the accounts behind the losses',
      find: () => ledgersOf(AUGUST_ACCOUNTS, { from: 64_112_881, to: 64_122_000 }),
    },
    trades: { asset: BLND, from: 64_112_881, to: 64_122_000 },
    notes: [
      ...COMMON,
      'After 04:44 we hold only the ledgers with a loss or a transaction from the same accounts. Between them we cannot see the pool, so the rules say "cannot tell". Open-market trades there come from Stellar\'s own API.',
    ],
    anchors: [64_112_340, 64_112_425, 64_112_521],
    marks: MARKS.august,
    reader: () => new August(),
  },
  'august-ordinary': {
    title: 'The Comet pool the day before, for comparison',
    every: [{ from: 64_103_500, to: 64_103_899 }],
    notes: [
      'About 40 minutes, in which the pool changed once, by a small deposit. It says nothing about how often the pool rules raise a false alarm.',
    ],
    anchors: [],
    marks: MARKS.august,
    reader: () => new August(),
  },
  december: {
    title: 'Six pools emptied one after another, 6 December 2026',
    every: [{ from: 65_854_809, to: 65_855_529 }],
    notes: [
      "The network's fingerprint covers every amount a pool announced, so what moved is proven. What a pool held before its first change that hour, its fee and its switch are not covered, so there we rely on the archive.",
      'We chose the six pools knowing what happened to them. The others are here to see whether a rule raises a false alarm. All of them run the same code.',
      'Of the 45 others, 7 had none or almost none of some coin before the record begins, and we did not count them. A watch that had been running longer could have raised a false alarm for 2 of them.',
      'Halley already asked whether a dollar would come home, but not of these pools. We put the question to them only afterwards.',
      'What a swap would have brought is worked out with the published formula. It gives the same number, to the last digit, as every ordinary swap in the record.',
      'The record has no second price for most of these coins, so Halley could not have said "fine", only "cannot tell" or "stop".',
      'Pools of this kind that nobody touched in this hour leave no trace in it, so we cannot count them.',
      'The time of the first public warning is not in the ledgers, so nothing is compared with it.',
    ],
    anchors: [
      65_854_957, 65_855_014, 65_855_016, 65_855_017, 65_855_018, 65_855_020, 65_855_432, 65_855_433, 65_855_434, 65_855_435, 65_855_436,
    ],
    marks: MARKS.december,
    reader: start => new December(start),
  },
} satisfies Record<string, Spec>
export type Name = keyof typeof SPECS
export const NAMES = Object.keys(SPECS) as Name[]
export const isName = (text: string): text is Name => text in SPECS

async function horizon(path: string) {
  for (let tries = 1; ; tries++) {
    try {
      const answer = await fetch(`${HORIZON}${path}`, { signal: AbortSignal.timeout(40_000) })
      if (!answer.ok) throw new Error(`Horizon answered ${answer.status}`)
      return (await answer.json()) as { _embedded: { records: Record<string, any>[] } }
    } catch (error) {
      if (tries === 6) throw error
      await new Promise(done => setTimeout(done, 2_000 * tries))
    }
  }
}
async function* pages(path: string, from: number) {
  for (let cursor = `${BigInt(from) << 32n}`; ; ) {
    const { records } = (await horizon(`${path}${path.includes('?') ? '&' : '?'}limit=200&order=asc&cursor=${cursor}`))._embedded
    yield* records
    if (records.length < 200) return
    cursor = records.at(-1)!.paging_token
  }
}
async function ledgersOf(accounts: string[], { from, to }: Range) {
  const found = new Set<number>()
  for (const account of accounts) {
    for await (const t of pages(`/accounts/${account}/transactions`, from)) {
      if (t.ledger > to) break
      found.add(t.ledger)
    }
  }
  return [...found]
}
async function tradesBetween({ asset, from, to }: Range & { asset: Asset }): Promise<Fact[]> {
  const out: Fact[] = []
  const pair = `/trades?base_asset_type=${asset.getAssetType()}&base_asset_code=${asset.getCode()}&base_asset_issuer=${asset.getIssuer()}&counter_asset_type=credit_alphanum4&counter_asset_code=USDC&counter_asset_issuer=${USDC.getIssuer()}`
  for await (const t of pages(pair, from)) {
    const ledger = Number(BigInt(t.paging_token.split('-')[0]) >> 32n)
    if (ledger > to) break
    const [amount, paid] = [parseUnits(t.base_amount, 7), parseUnits(t.counter_amount, 7)]
    if (amount > 0n && paid > 0n)
      out.push({ kind: 'trade', at: Date.parse(t.ledger_close_time) / 1_000, ledger, tx: '', amount: `${amount}`, paid: `${paid}` })
  }
  return out
}

/** Builds a record again from the original ledgers. */
export async function build(name: Name, folder: string, log: (text: string) => void = () => {}): Promise<Sealed> {
  const spec: Spec = SPECS[name]
  const inRange = (n: number) => spec.every.some(r => n >= r.from && n <= r.to)
  const every = spec.every.flatMap(r => Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i))
  const picked = ((await spec.picked?.find()) ?? []).filter(n => !inRange(n))
  const wanted = [...new Set([...every, ...picked])].sort((a, b) => a - b)
  const reader = spec.reader(wanted[0]!)
  const data: Dataset = {
    schema: 1,
    name,
    title: spec.title,
    source: {
      archive: ARCHIVE,
      other: spec.picked || spec.trades ? [HORIZON] : [],
      network: 'Public Global Stellar Network ; September 2015',
    },
    coverage: { every: spec.every, picked: spec.picked ? { why: spec.picked.why, count: picked.length } : null },
    notes: spec.notes,
    opening: [],
    facts: [],
    losses: [],
    ledgers: [],
  }
  let before: Closed | null = null
  for await (const closed of openMany(wanted, folder, spec.marks)) {
    if (before && closed.ledger === before.ledger + 1 && closed.previous !== before.hash)
      throw new Error(`ledger ${closed.ledger} does not follow the one before it`)
    const found = reader.read(closed)
    data.opening.push(...found.opening)
    data.facts.push(...found.facts)
    data.losses.push(...found.losses)
    data.ledgers.push([closed.ledger, closed.at, closed.hash, closed.file])
    if (data.ledgers.length % 100 === 0) log(`${data.ledgers.length} of ${wanted.length} ledgers read`)
    before = closed
  }
  // Without every ledger, an order book would have holes in it. And on a normal day a loan is only a loan.
  if (name === 'february-ordinary') Object.assign(data, { facts: data.facts.filter(f => f.kind === 'feed'), losses: [] })
  if (spec.trades) {
    const [held, end] = [new Set(name === 'february-ordinary' ? [] : wanted), data.ledgers.at(-1)![0]]
    const others = (await tradesBetween(spec.trades)).filter(t => !held.has(t.ledger) && (name === 'february-ordinary' || t.ledger <= end))
    data.facts = [...data.facts, ...others].sort((a, b) => a.at - b.at || a.ledger - b.ledger)
  }
  const start = data.ledgers[0]![1]
  data.opening = data.opening.map(f => ({ ...f, at: start - 1 }))
  return seal(data)
}

export const seal = (data: Dataset): Sealed => ({ digest: digest('dataset', data), data })

export async function load(name: Name, folder = 'datasets'): Promise<Sealed> {
  const sealed = JSON.parse(await readFile(`${folder}/${name}.json`, 'utf8')) as Sealed
  if (seal(sealed.data).digest !== sealed.digest) throw new Error(`${name} has been changed since it was recorded`)
  return sealed
}

export type Check = { what: string; ok: boolean; detail: string }

/** Checks a record against the original sources: fetches some of its ledgers again and compares every fact we took from them. */
export async function verify(name: Name, o: { sample?: number; folder?: string } = {}): Promise<Check[]> {
  const checks: Check[] = []
  const sealed = JSON.parse(await readFile(`${o.folder ?? 'datasets'}/${name}.json`, 'utf8')) as Sealed
  const { data } = sealed
  checks.push({ what: 'The record has not been changed', ok: seal(data).digest === sealed.digest, detail: sealed.digest.slice(0, 16) })
  const inOrder =
    data.facts.every((f, i) => i === 0 || f.at >= data.facts[i - 1]!.at) &&
    data.ledgers.every((l, i) => i === 0 || l[0] > data.ledgers[i - 1]![0])
  checks.push({
    what: 'Everything is in the order it happened',
    ok: inOrder,
    detail: `${data.facts.length} facts, ${data.ledgers.length} ledgers`,
  })
  const held = new Set(data.ledgers.map(l => l[0]))
  const missing = data.coverage.every.reduce(
    (n, r) => n + Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i).filter(l => !held.has(l)).length,
    0,
  )
  checks.push({ what: 'No ledger is missing where we claim to hold them all', ok: missing === 0, detail: `${missing} missing` })
  // The ledgers that matter most are named in our code. If the record chose them, a forger could steer us away.
  const size = o.sample ?? 4
  const spread = Array.from({ length: size }, (_, i) => data.ledgers[Math.floor(((i + 0.5) * data.ledgers.length) / size)]![0])
  for (const ledger of new Set([...SPECS[name].anchors, ...spread])) {
    const row = data.ledgers.find(l => l[0] === ledger)
    if (!row) {
      checks.push({ what: `Ledger ${ledger} is in the record`, ok: false, detail: 'missing' })
      continue
    }
    const closed = await openLedger(await download(ledger))
    const theirs = (await (await fetch(`${HORIZON}/ledgers/${ledger}`)).json()) as { hash?: string }
    checks.push({
      what: `Ledger ${ledger}: the archive and Stellar's own API agree with our record`,
      ok: closed.hash === row[2] && theirs.hash === row[2] && closed.file === row[3],
      detail: row[2].slice(0, 16),
    })
    const again = SPECS[name].reader(ledger).read(closed)
    const ordinary = name === 'february-ordinary'
    const theirsNow = [...again.facts.filter(f => !ordinary || f.kind === 'feed'), ...(ordinary ? [] : again.losses)]
    const ours = [
      ...data.facts.filter(f => f.ledger === ledger && (!ordinary || f.kind === 'feed')),
      ...data.losses.filter(l => l.ledger === ledger),
    ]
    const added = ours.filter(f => !theirsNow.some(t => agrees(f, t)))
    const lost = theirsNow.filter(t => !ours.some(f => agrees(f, t)))
    checks.push({
      what: `Ledger ${ledger}: reading it again gives the same facts`,
      ok: added.length + lost.length === 0,
      detail: `${theirsNow.length} found`,
    })
    const pools = again.opening.filter(f => f.kind === 'stable')
    if (pools.length)
      checks.push({
        what: `Ledger ${ledger}: before it, these pools were as our record says`,
        ok: pools.every(p => sameAsKnown(data, p)),
        detail: `${pools.length} pools`,
      })
  }
  return checks
}

/** A ledger also shows how a pool was before it. Our record must say the same. The pool may have been touched since, in a way we do not follow. */
export function sameAsKnown({ opening, facts }: Dataset, seen: Stable) {
  const known = [...opening, ...facts].findLast(f => f.kind === 'stable' && f.pool === seen.pool && f.ledger <= seen.ledger)
  const plain = (f: Fact) => ({ ...f, at: 0, ledger: 0, tx: '' })
  return known !== undefined && agrees(plain(known), plain(seen))
}

/** One ledger on its own may not mention everything the pool holds. Whatever it does mention must be the same in our record. */
function agrees(ours: unknown, seen: unknown): boolean {
  if (typeof ours !== 'object' || typeof seen !== 'object' || !ours || !seen) return ours === seen || seen === null
  const [a, b] = [ours as Record<string, unknown>, seen as Record<string, unknown>]
  return Object.keys({ ...a, ...b }).every(k => k in a && k in b && agrees(a[k], b[k]))
}
