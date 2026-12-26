import { BPS, constantProductOut, formatUnits, mulDivCeil } from '@orbit/domain'
import { type Sealed, guardPrice, scenarios } from '@orbit/history'
import type { PlanTerms, SavedCapacity } from '@orbit/sdk'

const ONE = 10_000_000n
const text = (n: bigint) => n.toString()
/** Our lab account holds 5 million of each coin, so no pool may need more than this. */
const MOST_IN_A_POOL = 2_000_000n * ONE
const [LEAST, MOST] = [ONE / 1_000n, 100_000n * ONE]
const show = (atoms: bigint) => formatUnits(atoms, 7).replace(/\.?0+$/, '')

/** Works out the guard's answer without asking it: 13 if the two prices disagree, 14 if too much would be lost. */
export function verdict(prices: readonly bigint[], amount: bigint, received: bigint): 0 | 13 | 14 {
  const [low, high] = prices[0]! < prices[1]! ? [prices[0]!, prices[1]!] : [prices[1]!, prices[0]!]
  if ((high - low) * BPS > low * 150n) return 13
  const fair = mulDivCeil(amount, low + (high - low) / 2n, ONE)
  return received * BPS < fair * 9_700n ? 14 : 0
}

/** Two pools of our own. One is small and one is ten times deeper. */
export function testCase(amount = 10_000n * ONE): PlanTerms {
  if (amount < LEAST || amount > MOST) throw new RangeError('choose an amount from 0.001 to 100000')
  const pool = (id: string, name: string, depth: bigint) => ({
    id,
    name,
    standsFor: `${name} of ours, holding ${depth} of each coin`,
    holds: [text(depth * ONE), text(depth * ONE)] as [string, string],
  })
  return {
    title: `Send ${show(amount)} through a small pool, or a deep one`,
    basis: { kind: 'our test case' },
    sells: 'ODUSD',
    amount: text(amount),
    prices: [text(ONE), text(ONE)],
    places: [pool('small', 'A small pool', 100_000n), pool('deep', 'A deep pool', 1_000_000n)],
    first: 'small',
    notes: [],
  }
}

/** How much of the second coin a pool must hold to pay exactly `offer` for `amount`, when it holds 20 times the amount of the first. */
export function standIn(amount: bigint, offer: bigint): [bigint, bigint] {
  const x = amount * 20n
  const after = amount * (BPS - 30n)
  return [x, mulDivCeil(offer, x * BPS + after, after)]
}

/**
 * Takes an answer about how much can go, and rebuilds the choice on the test network: one pool per place, each paying
 * exactly what that place offered for that amount.
 */
export function fromCapacity({ id, digest, report }: SavedCapacity, first?: string): PlanTerms {
  const { from, to, network, at } = report
  if (from === to) throw new RangeError('a round trip has several stops. Ask about one direction instead')
  if (!report.question.amount) throw new RangeError('that answer was not about one amount. Ask again with an amount')
  const amount = BigInt(report.question.amount)
  const seen = report.candidates.flatMap(c => {
    const stop = c.asked?.stops.length === 1 ? c.asked.stops[0]! : null
    return stop?.received && stop.fair && BigInt(stop.received) > 0n
      ? [{ id: c.id, name: c.name, received: BigInt(stop.received), fair: BigInt(stop.fair) }]
      : []
  })
  if (!seen.length) throw new RangeError('no place offered anything for that amount, so there is nothing to rebuild')
  const places = seen.map(s => {
    const [x, y] = standIn(amount, s.received)
    if (amount < LEAST || x > MOST_IN_A_POOL || y > MOST_IN_A_POOL)
      throw new RangeError('that amount is too small or too large for our test pools')
    return {
      id: s.id,
      name: s.name,
      standsFor: `${s.name}, which offered ${show(s.received)} ${to}`,
      holds: [text(x), text(y)] as [string, string],
    }
  })
  const price = text((seen[0]!.fair * ONE) / amount)
  const missing = report.candidates
    .filter(c => !seen.some(s => s.id === c.id))
    .map(
      c => `${c.name} ${c.asked?.verdict === 'unknown' ? 'gave us no answer' : 'offered nothing'} for this amount, so it has no pool here.`,
    )
  return {
    title: `Change ${show(amount)} ${from} into ${to}, as offered ${network === 'mainnet' ? 'on the real network' : 'by our test pools'} at ${at.slice(0, 19).replace('T', ' ')} UTC`,
    basis: { kind: 'capacity', report: id, digest, network, at, from, to },
    sells: 'ODUSD',
    amount: text(amount),
    prices: [price, price],
    places,
    first: pick(places, first ?? report.best ?? places[0]!.id),
    notes: [
      `${from === 'ODUSD' ? '' : `ODUSD stands for ${from} and ODEUR for ${to}. `}Only the offers for this one amount are copied, not the whole market behind them.`,
      'Both of our price feeds carry the one fair price from that answer.',
      ...missing,
    ],
  }
}

/** One second from a recorded incident, next to a market at a fair price. */
export function fromMoment(sealed: Sealed, moment: string, first?: string): PlanTerms {
  const all = scenarios(sealed)
  const s = all.find(x => x.id === moment)
  if (!s) throw new RangeError(`there is no such moment. Choose one of: ${all.map(x => x.id).join(', ') || 'none in this record'}`)
  const prices = s.sources.map(p => guardPrice(BigInt(p), s.buys)) as [bigint, bigint]
  const amount = BigInt(s.amount)
  const middle = (prices[0] + prices[1]) / 2n
  const [x, y] = [amount * 1_000n, (amount * 1_000n * middle) / ONE]
  const fair = (s.buys ? [x, y] : [y, x]).map(text) as [string, string]
  const places = [
    { id: 'then', name: 'The market at that moment', standsFor: 'A pool of ours at the price on offer at that second', holds: s.pool },
    {
      id: 'fair',
      name: 'A market at the fair price',
      standsFor: 'A deep pool of ours, halfway between the two price sources. It did not exist then',
      holds: fair,
    },
  ]
  return {
    title: s.title,
    basis: {
      kind: 'moment',
      dataset: sealed.data.name,
      moment,
      record: s.record,
      at: new Date(s.at * 1_000).toISOString(),
      changed: s.changed,
    },
    sells: s.buys ? 'ODUSD' : 'ODEUR',
    amount: s.amount,
    prices: prices.map(text) as [string, string],
    places,
    first: pick(places, first ?? 'then'),
    notes: [
      'This rebuilds prices with test coins. It does not touch the contracts that were attacked, and it is not proof that Halley would have acted at the time.',
      ...(sealed.data.name === 'august' ? ['Only one price source was in the record, so both of our feeds carry it.'] : []),
    ],
  }
}

function pick(places: { id: string }[], id: string) {
  if (!places.some(p => p.id === id)) throw new RangeError(`there is no "${id}". Choose one of: ${places.map(p => p.id).join(', ')}`)
  return id
}

/** What a place pays, by the contract's own formula. */
export function pays(t: PlanTerms, id: string): bigint {
  const [usd, eur] = t.places.find(p => p.id === id)!.holds.map(BigInt) as [bigint, bigint]
  return t.sells === 'ODUSD' ? constantProductOut(BigInt(t.amount), usd, eur) : constantProductOut(BigInt(t.amount), eur, usd)
}
