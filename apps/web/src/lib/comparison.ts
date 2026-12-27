import { atomsOf } from './ask.ts'

/** A spread needs at least two quotes. An absent offer is never a zero. */
export function comparison(places: { name: string; arrives: string | null; why: string | null }[]) {
  const rows = places.map(({ name, arrives, why }) => ({ name, why, amount: arrives === null ? null : atomsOf(arrives) }))
  const amounts = rows.flatMap(row => (row.amount === null ? [] : [row.amount])).sort((a, b) => (a === b ? 0 : a < b ? -1 : 1))
  return { rows, spread: amounts.length > 1 ? amounts.at(-1)! - amounts[0]! : null }
}
