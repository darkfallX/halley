/**
 * Why Halley takes the lower of two prices: `node apps/cli/src/two-prices.ts`. It works through 9,291 real swaps that other
 * people made, with the two prices that were known just before each one, and counts what each rule would have refused.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { lostMoney, lowerOf } from '@orbit/sdk'

/** The swap's transaction, what it brought, what it was worth outside and on Stellar's own exchange, and what it lost. */
type Row = [tx: string, got: number, outside: number, stellar: number, lossBps: number, lost: number]
const RULES = {
  'the price outside': (outside: bigint) => outside,
  "Stellar's own price": (_: bigint, stellar: bigint) => stellar,
  'the lower of the two': lowerOf,
}

/** Counts, for one limit, the losses that each rule refuses and the fair swaps that it refuses too. */
export function countRules(rows: Row[], limitBps: number) {
  const lost = (r: Row) => lostMoney({ lossBps: r[4], lost: `${r[5]}` })
  return Object.entries(RULES).map(([rule, fairBy]) => {
    const refused = rows.filter(([, got, outside, stellar]) => {
      const fair = fairBy(BigInt(outside), BigInt(stellar))
      return (fair - BigInt(got)) * 10_000n > BigInt(limitBps) * fair
    })
    const caught = refused.filter(lost).length
    return { rule, caught, wrong: refused.length - caught }
  })
}
export const readRows = async () => JSON.parse(await readFile('evidence/swaps/two-prices.json', 'utf8')) as Record<'week' | 'older', Row[]>

type Lost = [tx: string, account: number, place: string]
const readLost = async () => {
  const { week, older } = await readRows()
  const { lost } = JSON.parse(await readFile('evidence/swaps/who-lost.json', 'utf8')) as { lost: Lost[] }
  return { rows: new Map([...week, ...older].map(row => [row[0], row])), lost }
}
const isCaught = (row: Row) => countRules([row], 50)[2]!.caught > 0

/** How many accounts lost money, and for how many of them today's rule stops at least one loss. */
export async function byAccount() {
  const { rows, lost } = await readLost()
  const helped = lost.filter(l => isCaught(rows.get(l[0])!))
  return { accounts: new Set(lost.map(l => l[1])).size, helped: new Set(helped.map(l => l[1])).size }
}

/** Every loss in those swaps by the place where the payer sent it: how many people, and what today's rule stops. */
export async function byPlace() {
  const { rows, lost } = await readLost()
  return [...new Set(lost.map(l => l[2]))].map(place => {
    const here = lost.filter(l => l[2] === place)
    const all = here.map(l => rows.get(l[0])!)
    const caught = all.filter(isCaught)
    const dollars = (some: Row[]) => some.reduce((sum, r) => sum + Number(r[5]), 0) / 1e7
    const accounts = new Set(here.map(l => l[1])).size
    return { place, accounts, lost: all.length, dollars: dollars(all), caught: caught.length, saved: dollars(caught) }
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { week, older } = await readRows()
  for (const [name, rows] of [
    ['The week of 22 to 29 December', week],
    ['Older swaps, back to September', older],
  ] as const) {
    const lost = rows.filter(r => lostMoney({ lossBps: r[4], lost: `${r[5]}` })).length
    console.log(`\n${name}: ${rows.length.toLocaleString('en')} swaps, ${lost} lost money`)
    for (const limit of [50, 100])
      for (const { rule, caught, wrong } of countRules(rows, limit))
        console.log(`  ${(limit / 100).toFixed(1)}%  ${rule.padEnd(21)} catches ${caught} of ${lost}, and refuses ${wrong} fair ones`)
  }
  console.log('\nThe losses by the place where the payer sent the swap, at 0.5%')
  for (const { place, accounts, lost, dollars, caught, saved } of await byPlace())
    console.log(`  ${place.padEnd(23)} ${accounts} accounts, stops ${caught} of ${lost}, $${saved.toFixed(2)} of $${dollars.toFixed(2)}`)
  const { accounts, helped } = await byAccount()
  console.log(`\n${accounts} accounts lost money. For ${helped} of them it stops at least one loss.`)
}
