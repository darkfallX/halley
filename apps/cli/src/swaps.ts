import { readFile } from 'node:fs/promises'
import { formatUnits } from '@orbit/domain'
import {
  AccountCheck,
  FIVE_MINUTES,
  type Rates,
  ReadOnlyNetwork,
  SwapWatch,
  type Watch,
  check,
  minimumOf,
  readRates,
  whoIs,
} from '@orbit/mirror'
import { type AccountSwap, REAL_LOSS } from '@orbit/sdk'
import { say, total } from './rows.ts'

const network = async () => new ReadOnlyNetwork(JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as Watch)
const units = (atoms: string) => formatUnits(BigInt(atoms), 7).replace(/\.?0+$/, '')
const cents = (atoms: string) => `$${(Number(atoms) / 1e7).toFixed(2)}`

/** Needs no server, key or account: it only reads what other people did on the real network. */
export async function showSwaps(json?: boolean) {
  if (!json) console.log('Reading a week of real swaps from Stellar. This takes about two minutes, and sends nothing.\n')
  const watch = new SwapWatch(await network())
  await watch.look()
  const seen = watch.report()
  if (json) return console.log(JSON.stringify(seen, null, 2))
  console.log(
    `${seen.since?.slice(0, 16)} to ${seen.until?.slice(0, 16)} UTC: ${seen.read.toLocaleString('en')} swaps, all made by other people.`,
  )
  for (const { place, checked, lost } of seen.places)
    console.log(`  ${place.padEnd(9)} ${checked} checked, ${lost} lost 0.5% and ten cents or more`)
  const { otherCoins, partOfMore, noPrice } = seen.notChecked
  console.log(`  Not checked: ${otherCoins} of other coins, ${partOfMore} that were steps of a longer trade, ${noPrice} without a price\n`)
  for (const s of seen.worst) console.log(line(s))
  console.log(`\nLost together: ${cents(seen.lostInAll)}, against what the same money was worth on Stellar's own exchange.`)
}
/** One account's own swaps. Horizon gives 100 answers about prices in five minutes, and one question may use half of what we allow. */
export async function showAccount(asked: string, json?: boolean) {
  const who = whoIs(asked)
  if (!who) throw new Error('That is not a Stellar account (G...) or transaction.')
  if (!json) console.log("Reading this account's swaps from Stellar. This sends nothing.\n")
  const seen = await new AccountCheck(await network(), 160).look(who)
  if (json) return console.log(JSON.stringify(seen, null, 2))
  const { checked, lost, notChecked } = seen
  console.log(`${seen.since.slice(0, 16)} to ${seen.until.slice(0, 16)} UTC: ${checked} swaps checked, worth ${cents(seen.worth)}.`)
  console.log(`  Not checked: ${notChecked.notFollowed} with other coins or paid on to others, ${notChecked.noPrice} without a price`)
  if (seen.stopped === 'much') console.log('  Older ones were not read: there was too much to read at once.')
  console.log(
    `\n${lost ? `${lost} lost 0.5% and ten cents or more, ${cents(seen.lostInAll)} together.` : checked ? 'None lost 0.5% and ten cents or more.' : ''}`,
  )
  for (const s of seen.worst) console.log(line(s))
}
const line = (s: AccountSwap) =>
  `${s.at.slice(0, 16)}  ${s.place}: ${units(s.paid)} ${s.from} gave ${units(s.got)} ${s.to}, worth ${units(s.fair)}. Lost ${cents(s.lost)}, ${(s.lossBps / 100).toFixed(2)}%.${s.minimum ? ` Their minimum was ${units(s.minimum)}.` : ''}`

type Moved = { _embedded: { records: { asset_balance_changes?: { asset_code?: string; amount: string }[] }[] } }

/** The one real swap that we show, asked again from Stellar's public server. It uses nothing that we saved. */
export async function checkSwap() {
  const real = await network()
  const { horizon } = real.watch
  const ask = async <T>(path: string) => (await real.get(`${horizon}/transactions/${path}`)).json as T
  const moved = async (tx: string) =>
    (await ask<Moved>(`${tx}/operations`))._embedded.records
      .flatMap(r => r.asset_balance_changes ?? [])
      .map(m => `${units(m.amount.replace('.', ''))} ${m.asset_code ?? 'XLM'}`)
  const { minimum, fair, lost, next, pool, lossBps, ...swap } = REAL_LOSS
  const rates: Rates = { EURC: new Map(), XLM: new Map() }
  const at = Date.parse(swap.at)
  const [when, coins, least, then] = await Promise.all([
    ask<{ created_at: string }>(swap.tx),
    moved(swap.tx),
    minimumOf(real, swap),
    moved(next.tx),
    readRates(real, 'EURC', at - 3 * FIVE_MINUTES, at + 4 * FIVE_MINUTES, rates),
  ])
  const answer = check(swap, rates)
  const rows: [what: string, wanted: string, found: string][] = [
    ['when it happened', swap.at, when.created_at],
    ['what was sent and what came back', `${units(swap.paid)} EURC, ${units(swap.got)} USDC`, coins.join(', ')],
    ["the payer's own minimum", units(minimum), least ? units(least) : 'none'],
    ["what it was worth on Stellar's own exchange", units(fair), answer ? units(answer.fair) : 'no price'],
    ['what was lost', cents(lost), answer ? cents(answer.lost) : 'no price'],
    ['what somebody else paid for those euros in the same ledger', `${units(next.paid)} USDC`, then[0] ?? 'nothing'],
    ['and what they sold them for', `${units(next.got)} USDC`, then.at(-1) ?? 'nothing'],
  ]
  console.log(`Stellar transaction ${swap.tx}\n`)
  const verdicts = rows.map(([what, wanted, found]) => ({
    what: `${what}: ${wanted}`,
    verdict: wanted === found ? 'verified' : `mismatch: Stellar says ${found}`,
  }))
  console.log(verdicts.map(say).join('\n'))
  total(verdicts)
}
