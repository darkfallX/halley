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
}
