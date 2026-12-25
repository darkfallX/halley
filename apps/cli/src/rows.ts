import { readFile } from 'node:fs/promises'

type Row = { what: string; verdict: string }
/** Every reason in our older receipts, in the contract's own words. Stellar's ledger has a fingerprint of each. Kept by keep-words.ts. */
export const oldWords = async (): Promise<Record<string, string>> => JSON.parse(await readFile('evidence/words.json', 'utf8'))

/** Nobody can say any more, so it counts neither for nor against. */
export const isForgotten = (r: Row) => r.verdict === 'forgotten'
const isGood = (r: Row) => r.verdict === 'verified'

export const say = (r: Row) =>
  isGood(r) ? `ok  ${r.what}` : isForgotten(r) ? `--  ${r.what}: Stellar no longer keeps this reason` : `NO  ${r.what}: ${r.verdict}`

/** Adds it all up, and ends the program with an error if anything is wrong. */
export function total(rows: Row[]) {
  const [good, forgotten] = [rows.filter(isGood).length, rows.filter(isForgotten).length]
  console.log(`${good} of ${rows.length - forgotten} confirmed`)
  if (forgotten)
    console.log(
      `${forgotten} more cannot be asked for: Stellar's servers remember for about a week why something was refused or undone. That it moved nothing is confirmed.`,
    )
  if (good + forgotten !== rows.length) process.exitCode = 1
}
