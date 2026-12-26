import { BPS, formatUnits, mulDivCeil } from '@orbit/domain'
import { type Asset, type StopPlan, trip } from '@orbit/market'
import type { MaySend, Observation, SendPlace } from '@orbit/sdk'
import { isCoin } from './capacity.ts'
import { type Prices, judge, placesFor } from './lap.ts'
import type { Look, ReadOnlyNetwork } from './network.ts'
import { plain } from './observe.ts'
import { fairPrice } from './prices.ts'
import { pegOf } from './signs.ts'
import type { Coin } from './watch.ts'

/** What our watch knows already. Nothing in here is needed for an answer, but it can turn a "go" into a "wait". */
export type News = {
  /** The newest look. Its prices are used while they are fresh, which saves most of the questions. */
  look: Pick<Observation, 'at' | 'prices'> | null
  /** Open problems that concern every payment, in words, such as that Stellar stands still. */
  everywhere: string[]
  /** Open problems at one place. `size` is the smallest amount in dollars that they are about, with 7 decimals. */
  at: { venue: string; coins: string[] | null; size: bigint; title: string }[]
}
export const NO_NEWS: News = { look: null, everywhere: [], at: [] }

const VALID_MS = 60_000
/** One look a minute, and the time it takes. An older one is not used for prices. */
const PRICES_MS = 90_000
const ONE = 10_000_000n
export const USUAL_LOSS_BPS = 50

const shown = (atoms: bigint | string) => formatUnits(BigInt(atoms), 7)
const bare = (atoms: bigint | string) => shown(atoms).replace(/\.?0+$/, '')
/** Two decimals are plenty in a sentence, but not for less than one coin. */
const short = (atoms: bigint) => {
  if (atoms < ONE) return bare(atoms)
  const [whole, rest] = bare((atoms / 100_000n) * 100_000n).split('.')
  return `${BigInt(whole!).toLocaleString('en-US')}${rest ? `.${rest}` : ''}`
}
const percent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`

/** Fair prices for these coins, from the newest look if it has them all, or else asked for now. */
async function pricesOf(look: Look, coins: Coin[], known: News['look'], now: number): Promise<Prices> {
  const age = known ? now - Date.parse(known.at) : Infinity
  if (known && age >= 0 && age <= PRICES_MS && coins.every(c => known.prices[c]?.usd))
    return Object.fromEntries(coins.map(c => [c, { usd: BigInt(known.prices[c]!.usd!), used: [], rejected: [] }])) as unknown as Prices
  return Object.fromEntries(await Promise.all(coins.map(async c => [c, await fairPrice(look, c, Math.floor(now / 1_000))]))) as Prices
}

type Offer = SendPlace & { got: bigint; floor: bigint | null; bps: number | null; tooGood: boolean }

/** One quote, for exactly this amount, held against the fair price. */
async function offerOf(
  { id, plan, contract, code }: ReturnType<typeof placesFor>[number],
  amount: bigint,
  prices: Prices,
  maxLossBps: number,
  look: Look,
): Promise<Offer> {
  const { limits, assets } = look.network.watch
  const { from, to, venue } = plan
  let path: Asset[] = [from, to].map(c => ({ code: c, issuer: assets[c as Coin].issuer }))
  const kept: StopPlan = {
    ...plan,
    async quote(sent, used) {
      await look.checked(...code)
      const quote = await plan.quote(sent, used)
      path = quote.path ?? path
      return quote
    },
  }
  // The usual limits still say when an offer is too good to be true. The payer's own limit is only about losing.
  const { state, why, stops } = await trip(
    [kept],
    amount,
    judge(prices, { stopLossBps: limits.stopLossBps, lapLossBps: limits.stopLossBps }),
  )
  const { received, fair, lossBps, reason } = stops[0]!
  const over = state === 'healthy' && lossBps! > maxLossBps
  return {
    id,
    name: venue,
    answer: state === 'unknown' ? 'cannot tell' : state === 'healthy' && !over ? 'yes' : 'no',
    why: over ? `it would lose ${percent(lossBps!)}` : why,
    arrives: received && shown(received),
    loss: lossBps === null ? null : lossBps / 100,
    path,
    contract,
    got: BigInt(received ?? 0),
    floor: fair ? mulDivCeil(BigInt(fair), BPS - BigInt(maxLossBps), BPS) : null,
    bps: lossBps,
    tooGood: reason === 'too_good',
  }
}

/**
 * The question before a payment: may this much go this way, now? One quote from every place, and nothing is sent.
 * Only a good offer at an agreed price, from a place without an open problem, is a "go".
 */
export async function maySend(
  network: ReadOnlyNetwork,
  { from, to, amount, maxLossBps = USUAL_LOSS_BPS }: { from: string; to: string; amount: bigint; maxLossBps?: number | undefined },
  news: News = NO_NEWS,
  clock: () => number = Date.now,
): Promise<MaySend> {
  if (!isCoin(from) || !isCoin(to) || from === to) throw new RangeError(`cannot go from ${from} to ${to}`)
  if (amount <= 0n) throw new RangeError('the amount must be above zero')
  const { limits, amounts } = network.watch
  const allowed = Math.min(maxLossBps, limits.stopLossBps)
  const began = clock()
  const until = began + VALID_MS
  const say = (answer: MaySend['answer'], why: string, more: Partial<MaySend> = {}): MaySend => ({
    network: 'mainnet',
    question: { from, to, amount: shown(amount), maxLoss: allowed / 100 },
    answer,
    why,
    place: null,
    contract: null,
    path: null,
    arrives: null,
    atLeast: null,
    loss: null,
    at: new Date(began).toISOString(),
    validUntil: new Date(until).toISOString(),
    ledger: null,
    places: [],
    smaller: null,
    ...more,
  })

  let look: Look
  try {
    look = network.look((await network.provider(began)).provider)
  } catch {
    const stopped = await network.stopped().catch(() => null)
    return stopped
      ? say('wait', `Stellar itself has closed no ledger since ${new Date(stopped.closedAt).toISOString().slice(11, 19)} UTC.`)
      : say('cannot tell', 'We could not see the real network just now. That says nothing about it.')
  }
  const [prices, ways] = [await pricesOf(look, [...new Set<Coin>(['USDC', from, to])], news.look, began), placesFor(look, from, to)]
  const offers = (await Promise.all(ways.map(w => offerOf(w, amount, prices, allowed, look)))).sort((a, b) =>
    a.answer !== b.answer && (a.answer === 'yes' || b.answer === 'yes') ? (a.answer === 'yes' ? -1 : 1) : a.got > b.got ? -1 : 1,
  )
  const [oldest, newest] = [Math.min(...look.ledgers), Math.max(...look.ledgers)]
  const seen = { ledger: oldest, places: offers.map(({ got: _got, floor: _floor, bps: _bps, tooGood: _tooGood, ...place }) => place) }

  const priceless = [from, to].filter(c => !prices[c].usd)
  if (priceless.length)
    return say('cannot tell', `We found no agreed price for ${priceless.join(' and ')}, so we cannot tell what is fair.`, seen)
  if (news.everywhere[0]) return say('wait', `${news.everywhere[0]}.`, seen)
  const dollar = pegOf({ prices: { USDC: plain(prices.USDC) } })
  if (dollar.state === 'unsafe_under_policy') return say('wait', `USDC is away from its dollar: ${dollar.why}.`, seen)
  if (newest - oldest > limits.ledgerSkew)
    return say('cannot tell', `Our answers are ${newest - oldest} ledgers apart, so they do not belong together.`, seen)
  if (clock() >= until) return say('cannot tell', 'It took us longer than a minute to find out, so the answer is too old.', seen)

  const good = offers.filter(o => o.answer === 'yes')
  // Our watch sends a few fixed sizes. The one that covers this amount, and every smaller one, says something about it.
  const sizes = amounts.map(a => BigInt(a) * ONE)
  const trouble = (o: Offer, sent = amount) => {
    const dollars = (sent * prices[from].usd!) / 10n ** 14n
    const cover = sizes.find(s => s >= dollars) ?? sizes.at(-1)!
    return news.at.find(n => n.venue === o.name && n.size <= cover && (!n.coins || (n.coins.includes(from) && n.coins.includes(to))))
  }
  const best = good.find(o => !trouble(o))
  if (best)
    return say(
      'go',
      `${best.name} offers ${short(best.got)} ${to}, ${percent(Math.abs(best.bps!))} ${best.bps! < 0 ? 'better' : 'worse'} than a fair price, as a quote and not a promise.`,
      {
        ...seen,
        place: best.name,
        contract: best.contract,
        path: best.path,
        arrives: best.arrives,
        atLeast: shown(best.floor!),
        loss: best.loss,
      },
    )
  const unsure = offers.filter(o => o.answer === 'cannot tell')
  if (good[0]) {
    const only = unsure.length ? `Of the places we could check, which leaves out ${unsure.map(o => o.name).join(' and ')}, only` : 'Only'
    const why = `${only} ${good.map(o => o.name).join(' and ')} would do, and our watch has an open problem there`
    return say('wait', `${why}: ${trouble(good[0])!.title}.`, seen)
  }
  if (unsure.length)
    return say(
      'cannot tell',
      `No place we could check is good enough, and we got no answer about ${unsure.map(o => `${o.name} (${o.why})`).join(', ')}.`,
      seen,
    )
  // An offer that is too good is no loss, so it gets words of its own.
  const [odd, poor] = [offers.filter(o => o.tooGood), offers.filter(o => !o.tooGood)]
  const most = poor[0]
  const reason = most?.got ? `at ${most.name}, which offers most, ${most.why}` : poor.map(o => `${o.name}, ${o.why}`).join('; ')
  const no = `takes ${short(amount)} ${from} at a loss of ${percent(allowed)} or less`
  const strange = `${odd.map(o => `${o.name} offers ${percent(-o.bps!)} more than is fair`).join(' and ')}, which we would not trust`
  const why = !odd.length ? `No place ${no}: ${reason}` : poor.length ? `${strange}, and no other place ${no}` : strange
  // Only now is a second question worth it: would one coin go? If not, a smaller amount is no help either.
  const one = amount > ONE ? await Promise.all(ways.map(w => offerOf(w, ONE, prices, allowed, look))) : []
  if (!one.some(o => o.answer === 'yes' && !trouble(o, ONE))) return say('wait', `${why}.`, seen)
  const limit = allowed === USUAL_LOSS_BPS ? {} : { maxLoss: String(allowed / 100) }
  const link = `/size?${new URLSearchParams({ on: 'mainnet', from, to, amount: bare(amount), ...limit })}`
  return say('wait', `${why}. A smaller amount may fit.`, { ...seen, smaller: link })
}
