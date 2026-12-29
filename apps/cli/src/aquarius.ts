/**
 * Our guard and Aquarius, on the test network. Aquarius's own pool is asked for a trade in both directions, with today's real
 * prices beside it. The guard says no to the bad price and writes that on Stellar. Through the other direction it trades.
 *
 * Needs no server, and uses a new account of its own.
 *   node apps/cli/src/aquarius.ts             does it, and saves evidence/swaps/aquarius.json
 *   node apps/cli/src/aquarius.ts --verify    asks Stellar again about both transactions
 *   node apps/cli/src/aquarius.ts --put       puts our adapter on the network. Once is enough for everybody
 */
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { AQUARIUS, AQUARIUS_ROUTER, USDC, XLM, findAquarius, newAccount, orderFor, realPrices } from '@orbit/journeys'
import { parseUnits } from '@orbit/domain'
import { loadKeys } from '@orbit/keys'
import { ReadOnlyNetwork, type Watch } from '@orbit/mirror'
import { REASONS_GUARD } from '@orbit/routes'
import { allowAquarius, readManifest } from '@orbit/setup'
import { address, bytes, call, connect, i128, list, publicRecord, u64 } from '@orbit/stellar'
import { say, total } from './rows.ts'
import { putForAll } from './shared.ts'

/** Aquarius's oldest pool of USDC and XLM on the test network, with a fee of 0.3%. */
const POOL = 'CAYBMZYJCOMMOHOGOGBK7ANIKF3JPZAL4D7SWAPVPHC4WBMOUT5DJN5B'
const FILE = 'evidence/swaps/aquarius.json'
const ONE = 10_000_000n
const units = (n: bigint) => `${n / ONE}.${(n % ONE).toString().padStart(7, '0')}`
type Saved = {
  adapter: string
  pool: string
  guard: string
  account: string
  refused: { tx: string; sells: string; offered: string; atLeast: string; code: number; why: string }
  traded: { tx: string; sold: string; received: string; atLeast: string }
}

const { values } = parseArgs({ options: { put: { type: 'boolean' }, verify: { type: 'boolean' } } })
if (values.put) {
  const chain = await connect()
  const code = await chain.code(POOL)
  if (!code) throw new Error('that pool is not on the test network any more')
  await putForAll('aquarius-venue', AQUARIUS, [address(POOL), bytes(code)], { pool: POOL })
} else if (values.verify) await verify()
else await trade()

async function trade() {
  const [m, keys, chain] = [await readManifest(), await loadKeys(), await connect()]
  const found = await findAquarius(chain)
  if (!found || !m.connected) throw new Error('our adapter is not on the test network. Run: node apps/cli/src/aquarius.ts --put')
  for (const route of await allowAquarius(chain, keys.admin, m)) console.log(`${route}: our rules now allow Aquarius too`)
  const real = new ReadOnlyNetwork(JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as Watch, fetch)
  const who = await newAccount(chain, USDC)
  const me = who.publicKey()

  const prices = await realPrices({ real })
  const ready = async (way: 'out' | 'home', atoms: bigint) => {
    const feeders = [keys.feeder1, keys.feeder2]
    await Promise.all(m.connected!.feeds[way].map((f, i) => chain.send(feeders[i]!, call(f, 'set', i128(prices[way][i]!), u64(0n)))))
    return orderFor(chain, m, me, way, atoms, found.contract)
  }
  const quote = (coin: string, atoms: bigint) => chain.read(found.contract, 'quote', address(coin), i128(atoms)) as Promise<bigint>

  const offered = await quote(USDC.contract, ONE)
  const no = await chain.send(who, call(m.guard, 'check_and_record', await ready('out', ONE)))
  const [answer, code = 0] = no.value as [string, number?]
  const middle = (prices.out[0] + prices.out[1]) / 2n
  console.log(`1 USDC for ${units(offered)} XLM: ${answer === 'Accepted' ? 'allowed' : `refused, code ${code}: ${REASONS_GUARD[code]}`}`)

  const sells = 10n * ONE
  const yes = await chain.send(who, call(m.guard, 'execute_exact_in', await ready('home', sells)))
  const receipt = yes.value as { debit: bigint; credit: bigint; floor_out: bigint }
  console.log(
    `${units(receipt.debit)} XLM sold on Aquarius for ${units(receipt.credit)} USDC. The guard asked for ${units(receipt.floor_out)}`,
  )
  if (answer === 'Accepted') throw new Error('the pool offers a fair price today, so there is no refusal to save')
  const saved: Saved = {
    adapter: found.contract,
    pool: found.pool,
    guard: m.guard,
    account: me,
    refused: {
      tx: no.hash,
      sells: '1.0000000 USDC',
      offered: `${units(offered)} XLM`,
      atLeast: `${units((middle * 9_700n) / 10_000n)} XLM`,
      code,
      why: REASONS_GUARD[code]!,
    },
    traded: {
      tx: yes.hash,
      sold: units(receipt.debit),
      received: units(receipt.credit),
      atLeast: units(receipt.floor_out),
    },
  }
  await writeFile(FILE, `${JSON.stringify({ network: 'testnet', madeBy: 'node apps/cli/src/aquarius.ts', ...saved }, null, 1)}\n`)
}

type Changes = {
  _embedded: { records: { asset_balance_changes?: { amount: string; from?: string; to?: string; asset_code?: string }[] }[] }
}
/** Asks Stellar's public server, and Aquarius's own list of pools. */
async function verify() {
  const s = JSON.parse(await readFile(FILE, 'utf8')) as Saved
  const chain = await connect()
  const rows: { what: string; verdict: string }[] = []
  const add = (what: string, good: boolean | null) =>
    rows.push({ what, verdict: good === null ? 'missing' : good ? 'verified' : 'mismatch' })

  const [pinned, tokens] = [await chain.read(s.adapter, 'pool'), (await chain.read(s.pool, 'get_tokens')) as string[]]
  const theirs = (await chain.read(AQUARIUS_ROUTER, 'get_pools', list(tokens.map(address)))) as Record<string, string>
  add("the adapter's pool is in the list of Aquarius's own router", pinned === s.pool && Object.values(theirs).includes(s.pool))

  const moved = async (tx: string) => {
    const page = await publicRecord<Changes>(`/transactions/${tx}/operations`)
    return page?._embedded.records.flatMap(r => r.asset_balance_changes ?? []) ?? null
  }
  const no = await publicRecord<{ successful: boolean; source_account: string }>(`/transactions/${s.refused.tx}`)
  const none = no && (await moved(s.refused.tx))
  add(`the guard refused ${s.refused.offered} for ${s.refused.sells}, and no coins moved`, none && no.successful && none.length === 0)

  const yes = await publicRecord<{ successful: boolean; source_account: string }>(`/transactions/${s.traded.tx}`)
  const all = yes && (await moved(s.traded.tx))
  const is = (amount: string, wanted: string) => parseUnits(amount, 7) === parseUnits(wanted, 7)
  add(
    `the pool took ${s.traded.sold} ${XLM.code} from the account, and nobody in between held it`,
    all && yes.successful && all.some(c => c.from === s.account && c.to === s.pool && is(c.amount, s.traded.sold)),
  )
  add(
    `the pool paid ${s.traded.received} USDC to the account`,
    all?.some(c => c.from === s.pool && c.to === s.account && is(c.amount, s.traded.received)) ?? null,
  )
  add(`that is at least the ${s.traded.atLeast} the guard asked for`, parseUnits(s.traded.received, 7) >= parseUnits(s.traded.atLeast, 7))
  console.log(rows.map(say).join('\n'))
  total(rows)
}
