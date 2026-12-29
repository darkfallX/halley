import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk'
import { NoAnswer } from '@orbit/market'
import { type AccountSwap, type AccountSwaps, type SwapPlace, accountIn, lostMoney } from '@orbit/sdk'
import type { ReadOnlyNetwork } from './network.ts'
import { FIVE_MINUTES, LEAST, type Rates, check, readRates, worth } from './swaps.ts'
import type { Coin } from './watch.ts'

const DAY = 86_400_000
const DAYS = 90
const PAGE = 200
const MOST_PAGES = 5
/** Horizon sends the prices of this many stretches of five minutes at once: almost 17 hours. */
const SPAN = 200 * FIVE_MINUTES
/** Horizon gives one address about 100 answers about prices in five minutes. The watch of the week needs some of them. */
const PRICES_IN_FIVE = 70
/** This much of that stays free for whoever asks now, while the older prices are read in the background. */
const FOR_VISITORS = 40
const MOST_AT_ONCE = 6
const RESERVE_PAUSE = 5_000
const MOST_SHOWN = 12

/** The question itself is wrong. It is not about the network. */
export class NoSuchAccount extends Error {}
/** We ask a public server, and leave it room for everybody else. */
export class AskedTooMuch extends Error {}

type Asset = { asset_type?: string | undefined; asset_code?: string | undefined; asset_issuer?: string | undefined }
/** One operation, as Horizon tells it. Only what we read. */
export type Operation = Asset & {
  type: string
  paging_token: string
  created_at: string
  transaction_hash: string
  source_account: string
  from?: string
  amount?: string
  source_amount?: string
  source_asset_type?: string
  source_asset_code?: string
  source_asset_issuer?: string
  destination_min?: string
  parameters?: { type: string; value: string }[]
  asset_balance_changes?: (Asset & { from?: string; to?: string; amount: string })[]
}
type Swapped = Omit<AccountSwap, 'fair' | 'lossBps' | 'lost'>
type Found = { at: number; swap: Swapped | 'other' }

const atoms = (text: string) => BigInt(text.replace('.', ''))

/**
 * Did `account` give one coin and get another here? `other` means yes, but in a way that we cannot check:
 * with a coin that we do not follow, or with money that went on to somebody else. Null means no.
 * A contract call only counts when it calls itself a swap: borrowing against a coin looks just the same from outside.
 */
export function swapIn(op: Operation, account: string, { assets, swaps }: ReadOnlyNetwork['watch']): Swapped | 'other' | null {
  const coinOf = ({ asset_type, asset_code, asset_issuer }: Asset): Coin | null =>
    asset_type === 'native' ? 'XLM' : ((['USDC', 'EURC'] as const).find(c => c === asset_code && assets[c].issuer === asset_issuer) ?? null)
  const about = { tx: op.transaction_hash, at: op.created_at }
  if (op.type.startsWith('path_payment_strict_')) {
    if (op.from !== account || !op.amount || !op.source_amount) return null
    const { source_asset_type: asset_type, source_asset_code: asset_code, source_asset_issuer: asset_issuer } = op
    const [from, to] = [coinOf({ asset_type, asset_code, asset_issuer }), coinOf(op)]
    // The same coin in and out is a trader going round, or a plain payment. Either way nothing was swapped.
    if (asset_type === op.asset_type && asset_code === op.asset_code && asset_issuer === op.asset_issuer) return null
    if (!from || !to) return 'other'
    const minimum = op.destination_min === undefined ? null : `${atoms(op.destination_min)}`
    return { ...about, place: "Stellar's own exchange", from, to, paid: `${atoms(op.source_amount)}`, got: `${atoms(op.amount)}`, minimum }
  }
  if (op.type !== 'invoke_host_function') return null
  const [contract, name, ...args] = (op.parameters ?? []).map(p => () => scValToNative(xdr.ScVal.fromXDR(p.value, 'base64')) as unknown)
  const called = op.parameters?.[1]?.type === 'Sym' ? String(name!()) : ''
  if (!called.includes('swap')) return null
  // What the account has more or less of at the end, for each coin.
  const net = new Map<string, { coin: Coin | null; sum: bigint }>()
  for (const move of op.asset_balance_changes ?? []) {
    const key = [move.asset_type, move.asset_code, move.asset_issuer].join()
    const one = net.get(key) ?? { coin: coinOf(move), sum: 0n }
    if (move.from === account) one.sum -= atoms(move.amount)
    if (move.to === account) one.sum += atoms(move.amount)
    net.set(key, one)
  }
  const gave = [...net.values()].filter(c => c.sum < 0n)
  const got = [...net.values()].filter(c => c.sum > 0n)
  if (gave.length !== 1 || got.length !== 1) return gave.length ? 'other' : null
  const [{ coin: from, sum: out }, { coin: to, sum: back }] = [gave[0]!, got[0]!]
  if (!from || !to) return 'other'
  const at = String(contract!())
  const place = (Object.keys(swaps) as SwapPlace[]).find(p => swaps[p].id === at) ?? 'another exchange'
  const spot = place === 'another exchange' ? undefined : LEAST[called]?.[1]
  const least = spot === undefined ? undefined : args[spot]?.()
  return { ...about, place, from, to, paid: `${-out}`, got: `${back}`, minimum: typeof least === 'bigint' ? `${least}` : null }
}

/** An account as people write it, or the hash of a transaction. Also taken out of a link to an explorer. */
export function whoIs(text: string): { account: string } | { tx: string } | null {
  const word = accountIn(text)
  if (!word) return null
  if (word.length === 64) return { tx: word.toLowerCase() }
  if (StrKey.isValidEd25519PublicKey(word)) return { account: word }
  // One company account can carry a number for each customer. The money sits in the account below it: the first 32 bytes.
  return StrKey.isValidMed25519PublicKey(word)
    ? { account: StrKey.encodeEd25519PublicKey(StrKey.decodeMed25519PublicKey(word).subarray(0, 32)) }
    : null
}

/**
 * Reads the swaps of one account, when somebody asks. It is given no keys, so it can only look. Once started, it also reads the
 * prices of the last 90 days bit by bit, so that an answer needs nothing but the account's own record.
 */
export class AccountCheck {
  readonly #network: ReadOnlyNetwork
  readonly #most: number
  readonly #rates: Rates = { EURC: new Map(), XLM: new Map() }
  /** The stretches whose prices we have, or are getting, and until when that holds. */
  readonly #spans = new Map<string, { work: Promise<unknown>; until: number }>()
  /** When we asked for prices, in the last five minutes. */
  #asked: number[] = []
  #busy = 0
  readonly #waiting: (() => void)[] = []
  #stopped = false
  #timer: NodeJS.Timeout | undefined

  constructor(network: ReadOnlyNetwork, mostPrices = PRICES_IN_FIVE) {
    this.#network = network
    this.#most = mostPrices
  }

  /** Reads one older stretch of prices every few seconds, the newest first. */
  start(pause = RESERVE_PAUSE) {
    const next = async () => {
      const span = this.missing()[0]
      if (span && this.#left() > FOR_VISITORS) await this.#prices(span).catch(() => {})
      if (!this.#stopped) this.#timer = setTimeout(next, span ? pause : 60_000)
    }
    void next()
  }
  stop() {
    this.#stopped = true
    clearTimeout(this.#timer)
  }

  /** The stretches of the last 90 days whose prices we do not have yet. The one that is not over is read when somebody needs it. */
  missing(now = Date.now()): string[] {
    const [last, count] = [Math.floor(now / SPAN) - 1, Math.ceil((DAYS * DAY) / SPAN)]
    return Array.from({ length: count }, (_, i) => [`EURC ${last - i}`, `XLM ${last - i}`])
      .flat()
      .filter(s => !this.#has(s, now))
  }

  async look(who: { account: string } | { tx: string }, now = Date.now()): Promise<AccountSwaps> {
    const account = 'account' in who ? who.account : await this.#behind(who.tx)
    let { found, since, stopped } = await this.#swaps(account, now)
    // The newest first, for as long as we have the prices or may still ask for them. The next visitor gets a share too.
    const spans = new Set<string>()
    let left = Math.ceil(this.#left(now) / 2)
    const cut = found.findIndex(({ swap }) => {
      const more = swap === 'other' ? [] : spansOf(swap, now).filter(s => !spans.has(s))
      left -= more.filter(s => !this.#has(s, now)).length
      if (left < 0) return true
      for (const s of more) spans.add(s)
      return false
    })
    if (cut === 0) throw new AskedTooMuch('we have asked Stellar for many prices just now. Please try again in five minutes')
    if (cut > 0) [since, stopped, found] = [found[cut - 1]!.at, 'much', found.slice(0, cut)]
    const swaps = found.flatMap(({ swap }) => (swap === 'other' ? [] : swap))
    await Promise.all([...spans].map(s => this.#prices(s, now)))
    const checked: AccountSwap[] = swaps.flatMap(s => check(s, this.#rates, moved(s)) ?? [])
    const lost = checked.filter(lostMoney).sort((a, b) => (BigInt(a.lost) > BigInt(b.lost) ? -1 : 1))
    this.#forget(now)
    return {
      account: 'account' in who ? account : null,
      until: new Date(now).toISOString(),
      since: new Date(since).toISOString(),
      stopped,
      checked: checked.length,
      worth: `${checked.reduce((all, s) => all + (BigInt(s.got) * worth(s, this.#rates, moved(s))!.dollars) / 10_000_000n, 0n)}`,
      notChecked: { notFollowed: found.length - swaps.length, noPrice: swaps.length - checked.length },
      lost: lost.length,
      lostInAll: `${lost.reduce((all, s) => all + BigInt(s.lost), 0n)}`,
      worst: lost.slice(0, MOST_SHOWN),
      latest: checked.slice(0, MOST_SHOWN),
    }
  }

  /** Whose swap was this? Somebody else may have sent the transaction for them, so the swap decides. */
  async #behind(tx: string) {
    const ops = await this.#operations(`/transactions/${tx}/operations?limit=${PAGE}`)
    for (const op of ops)
      for (const one of new Set([op.source_account, op.from, ...(op.asset_balance_changes ?? []).map(m => m.from)]))
        if (one && StrKey.isValidEd25519PublicKey(one) && swapIn(op, one, this.#network.watch)) return one
    throw new NoSuchAccount('there is no swap in that transaction')
  }

  async #swaps(account: string, now: number): Promise<{ found: Found[]; since: number; stopped: AccountSwaps['stopped'] }> {
    const oldest = now - DAYS * DAY
    const found: Found[] = []
    let cursor = ''
    for (let page = 1; ; page++) {
      const ops = await this.#operations(`/accounts/${account}/operations?order=desc&limit=${PAGE}${cursor && `&cursor=${cursor}`}`)
      for (const op of ops) {
        const at = Date.parse(op.created_at)
        if (at < oldest) return { found, since: oldest, stopped: 'days' }
        const swap = swapIn(op, account, this.#network.watch)
        if (swap) found.push({ at, swap })
      }
      const last = ops.at(-1)
      if (ops.length < PAGE) return { found, since: oldest, stopped: 'start' }
      if (page === MOST_PAGES) return { found, since: Date.parse(last!.created_at), stopped: 'much' }
      cursor = last!.paging_token
    }
  }

  async #operations(path: string): Promise<Operation[]> {
    const { json } = await this.#inTurn(() => this.#network.get(`${this.#network.watch.horizon}${path}`)).catch(error => {
      if (/answered 404$/.test((error as Error).message)) throw new NoSuchAccount('the real network has no such account or transaction')
      throw error
    })
    const rows = (json as { _embedded?: { records?: Operation[] } })._embedded?.records
    if (!rows) throw new NoAnswer('Horizon sent no operations')
    return rows
  }

  #has = (span: string, now: number) => (this.#spans.get(span)?.until ?? 0) > now
  #left(now = Date.now()) {
    this.#asked = this.#asked.filter(at => at > now - FIVE_MINUTES)
    return this.#most - this.#asked.length
  }

  #prices(span: string, now = Date.now()): Promise<unknown> {
    if (this.#has(span, now)) return this.#spans.get(span)!.work
    const [coin, number] = span.split(' ') as ['EURC' | 'XLM', string]
    const start = Number(number) * SPAN
    this.#asked.push(now)
    const work = this.#inTurn(() => readRates(this.#network, coin, start, start + SPAN - 1, this.#rates))
    // The last five minutes are still changing, so a stretch that is not over is soon read again.
    this.#spans.set(span, { work, until: start + SPAN > now - 2 * FIVE_MINUTES ? now + 60_000 : Infinity })
    work.catch(() => this.#spans.delete(span))
    return work
  }

  /** Only a few questions at a time. Horizon is often busy for a moment, so we ask up to three times. A clear no is a no. */
  async #inTurn<T>(question: () => Promise<T>): Promise<T> {
    if (this.#busy >= MOST_AT_ONCE) await new Promise<void>(go => this.#waiting.push(go))
    else this.#busy++
    try {
      for (let tries = 1; ; tries++) {
        try {
          return await question()
        } catch (error) {
          if (!(error instanceof NoAnswer) || /answered 4/.test(error.message) || tries === 3) throw error
          await new Promise(done => setTimeout(done, this.#network.patience * 2 ** tries))
        }
      }
    } finally {
      const next = this.#waiting.shift()
      if (next) next()
      else this.#busy--
    }
  }

  #forget(now: number) {
    const oldest = now - (DAYS + 2) * DAY
    for (const span of this.#spans.keys()) if ((Number(span.split(' ')[1]) + 1) * SPAN < oldest) this.#spans.delete(span)
    for (const rates of Object.values(this.#rates)) for (const time of rates.keys()) if (time * FIVE_MINUTES < oldest) rates.delete(time)
  }
}

/** Which prices one swap needs: a quarter of an hour on both sides, for each coin that is not a dollar. */
const spansOf = ({ from, to, at }: Swapped, now: number) => {
  const around = [-3, 4].map(n => Math.floor(Math.min(Date.parse(at) + n * FIVE_MINUTES, now) / SPAN))
  return [from, to].filter(c => c !== 'USDC').flatMap(coin => [...new Set(around)].map(n => `${coin} ${n}`))
}

const moved = (s: Swapped) => s.place === "Stellar's own exchange"
