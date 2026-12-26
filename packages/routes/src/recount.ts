import { type rpc, scValToNative, xdr } from '@stellar/stellar-sdk'
import { type Chain, NoAnswer, TESTNET } from '@orbit/stellar'
import type { Manifest } from './manifest.ts'

/** One trade that our guard let through, as Stellar noted it down. */
export type Trade = {
  account: string
  route: string
  /** The guard numbers the trades of every account: 0, 1, 2, and so on. */
  number: number
  paid: string
  got: string
  tx: string
  ledger: number
  at: string
}
/** A dollar that left and has not come home. `holds` is what its account has in euros now, or null when nobody could tell. */
export type Away = Pick<Trade, 'account' | 'tx' | 'ledger' | 'at' | 'paid' | 'got'> & { holds?: string | null }
export type Pairs = {
  left: number
  home: number
  onTheWay: number
  away: Away[]
  late: { account: string; out: string; home: string; seconds: number }[]
}
export type Recount = Pairs & {
  network: string
  guard: string
  countedAt: string
  from: { ledger: number; at: string }
  to: { ledger: number; at: string }
  /** False when Stellar's server no longer remembers back to when these contracts were made. */
  everyLap: boolean
  questions: number
}

const SECONDS_PER_LEDGER = 5
/** A lap takes about half a minute. After this long, a dollar that is not home is not just on its way. */
const LONGEST_LAP = 300 / SECONDS_PER_LEDGER

/**
 * A dollar is home when the very next trade of the same account sent the same amount back. Nothing else counts, and nothing is
 * taken from our own records.
 */
export function pairUp(trades: Trade[], newest: number): Pairs {
  const key = (account: string, number: number) => `${account}/${number}`
  const homes = new Map(trades.filter(t => t.route === 'HOME').map(t => [key(t.account, t.number), t]))
  const result: Pairs = { left: 0, home: 0, onTheWay: 0, away: [], late: [] }
  for (const out of trades.filter(t => t.route === 'OUT')) {
    result.left++
    const home = homes.get(key(out.account, out.number + 1))
    if (home && home.paid === out.got) {
      result.home++
      const took = home.ledger - out.ledger
      if (took > LONGEST_LAP) result.late.push({ account: out.account, out: out.tx, home: home.tx, seconds: took * SECONDS_PER_LEDGER })
    } else if (!home && newest - out.ledger <= LONGEST_LAP) result.onTheWay++
    else {
      const { account, tx, ledger, at, paid, got } = out
      result.away.push({ account, tx, ledger, at, paid, got })
    }
  }
  return result
}

type Server = Pick<rpc.Server, 'getEvents' | 'getHealth'>
/** A full week took about 13 questions. */
const MOST_QUESTIONS = 100

/** Every trade that this guard let through, as far back as the server remembers. A part of them is never passed off as all. */
export async function tradesOf(server: Server, guard: string, pause = 1_000) {
  const wanted = [xdr.ScVal.scvSymbol('executed').toXDR('base64'), '**']
  const filters: rpc.Api.EventFilter[] = [{ type: 'contract', contractIds: [guard], topics: [wanted] }]
  // The oldest ledger is forgotten every five seconds, so we begin a minute after it.
  const from = (await askAgain(() => server.getHealth(), pause)).oldestLedger + 12
  const trades: Trade[] = []
  let cursor: string | null = null
  for (let questions = 2; questions <= MOST_QUESTIONS; questions++) {
    const where: { cursor: string } | { startLedger: number } = cursor ? { cursor } : { startLedger: from }
    const page: rpc.Api.GetEventsResponse = await askAgain(() => server.getEvents({ ...where, filters, limit: 1_000 }), pause)
    trades.push(...page.events.map(tradeIn))
    // The first half of a cursor is the ledger that the server has read up to.
    const reached = Number(BigInt(page.cursor.split('-')[0]!) >> 32n)
    if (!page.events.length && reached >= page.latestLedger - 1) return { trades, from, page, questions }
    if (page.cursor === cursor) break
    cursor = page.cursor
  }
  throw new Error('the server did not tell us everything, so nothing was counted')
}

function tradeIn(e: rpc.Api.EventResponse): Trade {
  const [, account, route] = e.topic.map(t => scValToNative(t) as string)
  const { nonce, receipt } = scValToNative(e.value) as { nonce: bigint; receipt: { debit: bigint; credit: bigint } }
  const [paid, got] = [`${receipt.debit}`, `${receipt.credit}`]
  return { account: account!, route: route!, number: Number(nonce), paid, got, tx: e.txHash, ledger: e.ledger, at: e.ledgerClosedAt }
}

/** Counts the dollars that left and the ones that came home. It asks Stellar's public server only: no key, and nothing of ours. */
export async function recount(chain: Pick<Chain, 'balance'> & { server: Server }, m: Manifest, pause?: number): Promise<Recount> {
  const { trades, from, page, questions } = await tradesOf(chain.server, m.guard, pause)
  const { away, ...pairs } = pairUp(trades, page.latestLedger)
  const looked: Away[] = []
  for (const a of away) {
    const holds = await chain.balance(m.assets.ODEUR, a.account).catch(() => null)
    looked.push({ ...a, holds: holds === null ? null : `${holds}` })
  }
  const newest = Number(page.latestLedgerCloseTime) * 1_000
  const time = (ledger: number) => new Date(newest - (page.latestLedger - ledger) * SECONDS_PER_LEDGER * 1_000).toISOString()
  return {
    network: TESTNET.name,
    guard: m.guard,
    countedAt: new Date().toISOString(),
    from: { ledger: from, at: time(from) },
    to: { ledger: page.latestLedger, at: time(page.latestLedger) },
    everyLap: Number(page.oldestLedgerCloseTime) * 1_000 < Date.parse(m.deployedAt),
    questions,
    ...pairs,
    away: looked,
  }
}

/** The public server is sometimes too busy. Asking the same question twice changes nothing. */
async function askAgain<T>(ask: () => Promise<T>, pause: number): Promise<T> {
  for (let tries = 1; ; tries++)
    try {
      return await ask()
    } catch (error) {
      if (tries === 5) throw new NoAnswer(`Stellar's test server gave no usable answer: ${(error as Error).message}`)
      await new Promise(done => setTimeout(done, pause * 2 ** tries))
    }
}
