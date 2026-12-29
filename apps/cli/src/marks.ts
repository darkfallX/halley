/**
 * Checks our marks without believing us: `pnpm orbit marks [server]`. It takes the newest swaps that Halley marked, and asks
 * Stellar's own two public servers about each: was our price on Stellar before the swap, was it still good, does it say what we
 * claim, and did the swap pay that much?
 */
import { readFile } from 'node:fs/promises'
import { ReadOnlyNetwork, type Watch } from '@orbit/mirror'
import { Halley, NOTE_GOOD_FOR_MS, saidBy } from '@orbit/sdk'
import { publicRecord } from '@orbit/stellar'
import { say, total } from './rows.ts'

type Transaction = { created_at: string; source_account: string; successful: boolean }
type Operations = {
  _embedded: { records: { type: string; name?: string; value?: string; asset_balance_changes?: { amount: string }[]; amount?: string }[] }
}
const atoms = (amount: string) => BigInt(amount.replace('.', ''))

export async function checkMarks(server: string, most = 20) {
  const real = new ReadOnlyNetwork(JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as Watch)
  const mainnet = async <T>(path: string) => (await real.get(`${real.watch.horizon}/transactions/${path}`)).json as T
  const { account, scores, before, notes, latest, telling } = await new Halley(server).marks()
  console.log(`${notes.toLocaleString('en')} prices written by ${account}`)
  for (const [{ limitBps, judged, rightlyRefused, wronglyRefused, missed }, how] of [
    ...scores.map(s => [s, ''] as const),
    ...(before ?? []).map(s => [s, ', with the price outside alone'] as const),
  ])
    console.log(
      `At ${(limitBps / 100).toFixed(1)}%${how}: ${judged} swaps marked, ${rightlyRefused} losses refused, ${missed} missed, ${wronglyRefused} fair ones refused`,
    )
  const marked = [...new Map([...telling, ...latest].filter(m => m.price).map(m => [m.swap.tx, m])).values()].slice(0, most)
  if (!marked.length) return console.log('No swap has been marked yet. A swap is marked about 20 minutes after it is made.')
  const rows = await Promise.all(
    marked.map(async ({ swap, saidBps, price }) => {
      const [note, inside, then, moves] = await Promise.all([
        publicRecord<Transaction>(`/transactions/${price}`),
        publicRecord<Operations>(`/transactions/${price}/operations`),
        mainnet<Transaction>(swap.tx),
        mainnet<Operations>(`${swap.tx}/operations`),
      ])
      const early = note && Date.parse(then.created_at) - Date.parse(note.created_at)
      const entry = (name: string) => {
        const value = inside?._embedded.records.find(r => r.type === 'manage_data' && r.name === name)?.value
        return value ? Buffer.from(value, 'base64').toString() : null
      }
      const written = entry('price')
      const amounts = moves._embedded.records.flatMap(r => [
        ...(r.asset_balance_changes ?? []).map(c => atoms(c.amount)),
        ...(r.amount ? [atoms(r.amount)] : []),
      ])
      const verdict =
        note === null || early === null || !written
          ? 'missing'
          : note.source_account !== account || !note.successful
            ? 'mismatch: that price is not from our account'
            : early <= 0 || early > NOTE_GOOD_FOR_MS
              ? 'mismatch: the price was not there in time'
              : saidBy(written, swap, entry('stellar')) !== saidBps
                ? 'mismatch: the price says something else'
                : amounts.includes(BigInt(swap.paid)) && amounts.includes(BigInt(swap.got))
                  ? 'verified'
                  : 'mismatch: other amounts moved'
      return { what: `${swap.tx.slice(0, 8)} our price was there ${Math.round((early || 0) / 1_000)} s before it`, verdict }
    }),
  )
  console.log(`\n${rows.map(say).join('\n')}`)
  total(rows)
}
