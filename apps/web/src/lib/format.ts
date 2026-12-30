import type { Status } from '@orbit/sdk'

/**
 * "1825" is 1,825, and a fraction stays as it is. The browser's own `toLocaleString` loads its rules for every language the first time,
 * which took a slow phone most of a second in the middle of a scroll.
 */
export const commas = (n: number | bigint | string) => String(n).replace(/^-?\d+/, whole => whole.replace(/\B(?=(\d{3})+$)/g, ','))
const MONTHS = 'January February March April May June July August September October November December'.split(' ')
/** "24 December", in the time that Stellar keeps. */
export const day = (at: string) => `${new Date(at).getUTCDate()} ${MONTHS[new Date(at).getUTCMonth()]}`

/** Whole base units with 7 decimals, as people write them: "9905639" is 0.9905639. */
export function coins(atoms: string | bigint, most = 7): string {
  const n = BigInt(atoms)
  const size = n < 0n ? -n : n
  const rest = (size % 10_000_000n).toString().padStart(7, '0').slice(0, most).replace(/0+$/, '')
  return `${n < 0n ? '-' : ''}${commas(size / 10_000_000n)}${rest ? `.${rest}` : ''}`
}
export const percent = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`

export function howLong(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} s`
  if (s < 3_600) return `${Math.floor(s / 60)} min${s % 60 && s < 600 ? ` ${s % 60} s` : ''}`
  if (s < 86_400) return `${Math.floor(s / 3_600)} h`
  const days = Math.floor(s / 86_400)
  return `${days} day${days === 1 ? '' : 's'}`
}
export function ago(at: string, now = Date.now()) {
  const s = (now - Date.parse(at)) / 1000
  return s < 5 ? 'just now' : `${howLong(s < 60 ? s : s - (s % 60))} ago`
}
const times = (n: number) => (n === 1 ? 'once' : `${commas(n)} times`)
/** Every public lap there ever was, a sentence at a time. It never left while Halley was off or on hold, and that is said too. */
export function tally({ since, due, home, neverLeft }: NonNullable<Status['record']>): string[] {
  const came = home === due && due > 1 ? 'every time' : times(home)
  return [`Due home ${times(due)} since ${day(since)}.`, `Came home ${came}.`, ...(neverLeft ? [`Never left ${times(neverLeft)}.`] : [])]
}
/** "Pool B, ten times deeper" is Pool B in a sentence. */
export const brief = (place: string) => place.split(',')[0]!
export const short = (id: string) => (id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id)
export const clock = (at: string | number) => new Date(at).toISOString().slice(11, 19)

export const explorer = {
  mainnet: (hash: string) => `https://stellar.expert/explorer/public/tx/${hash}`,
  testnet: (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  'arc-testnet': (hash: string) => `https://testnet.arcscan.app/tx/${hash}`,
  account: (id: string) => `https://stellar.expert/explorer/testnet/account/${id}`,
  contract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
}
