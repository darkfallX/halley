/**
 * What happens after Halley says no: `node apps/cli/src/after.ts`. For six real swaps that our price refused, it asks Stellar's
 * public server about the next payment of at least that size on Stellar's own exchange, and works out what the same amount brings
 * at that payment's average price. A larger payment never gets a better average from the same offers, so this is the careful count.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { ReadOnlyNetwork, type Watch } from '@orbit/mirror'
import { say, total } from './rows.ts'

type Paid = { tx: string; at: string; paid: string; got: string }
type Refused = Paid & { least: string; price: string; later: Paid }
type Operation = {
  type: string
  source_amount?: string
  amount?: string
  source_asset_issuer?: string
  asset_issuer?: string
  path?: unknown[]
}

export const readRefused = async () => (JSON.parse(await readFile('evidence/swaps/after-a-no.json', 'utf8')) as { swaps: Refused[] }).swaps
/** The same amount at the average price of the later payment. */
export const sameSize = ({ paid, later }: Refused) => (BigInt(paid) * BigInt(later.got)) / BigInt(later.paid)
export const minutesLater = ({ at, later }: Refused) => (Date.parse(later.at) - Date.parse(at)) / 60_000

const atoms = (amount = '0') => amount.replace('.', '').replace(/^0+(?=\d)/, '')
const units = (amount: bigint | string) => (Number(amount) / 1e7).toFixed(2)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as Watch
  const real = new ReadOnlyNetwork(watch)
  const ask = async <T>(path: string) => (await real.get(`${watch.horizon}/transactions/${path}`)).json as T
  const rows = []
  for (const s of await readRefused()) {
    const { later } = s
    const found = await ask<{ successful: boolean; created_at: string }>(later.tx)
    const { records } = (await ask<{ _embedded: { records: Operation[] } }>(`${later.tx}/operations`))._embedded
    const isIt = (o: Operation) =>
      o.source_asset_issuer === watch.assets.USDC?.issuer &&
      o.asset_issuer === watch.assets.EURC?.issuer &&
      o.path?.length === 0 &&
      atoms(o.source_amount) === later.paid &&
      atoms(o.amount) === later.got
    const right = found.successful && found.created_at === later.at && records.some(isIt) && sameSize(s) >= BigInt(s.least)
    const what = `${s.tx.slice(0, 8)} ${units(s.paid)} dollars got ${units(s.got)} euros. ${Math.round(minutesLater(s))} minutes later the same amount was worth ${units(sameSize(s))}`
    rows.push({ what, verdict: right ? 'verified' : 'mismatch' })
  }
  console.log(rows.map(say).join('\n'))
  total(rows)
}
