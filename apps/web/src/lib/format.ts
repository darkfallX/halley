/** Whole base units with 7 decimals, as people write them: "9905639" is 0.9905639. */
export function coins(atoms: string | bigint, most = 7): string {
  const n = BigInt(atoms)
  const size = n < 0n ? -n : n
  const rest = (size % 10_000_000n).toString().padStart(7, '0').slice(0, most).replace(/0+$/, '')
  return `${n < 0n ? '-' : ''}${(size / 10_000_000n).toLocaleString('en-US')}${rest ? `.${rest}` : ''}`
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
const times = (n: number) => (n === 1 ? 'once' : `${n.toLocaleString('en-US')} times`)
/** Every public lap there ever was, in two sentences. The ones that never left or never got home are among those that were due. */
export function tally({ since, due, home }: { since: string; due: number; home: number }): string {
  const day = new Date(since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  return `Due home ${times(due)} since ${day}. Came home ${home === due && due > 1 ? 'every time' : times(home)}.`
}
/** "Pool B, ten times deeper" is Pool B in a sentence. */
export const brief = (place: string) => place.split(',')[0]!
export const short = (id: string) => (id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id)
export const clock = (at: string | number) => new Date(at).toISOString().slice(11, 19)

export const explorer = {
  testnet: (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  'arc-testnet': (hash: string) => `https://testnet.arcscan.app/tx/${hash}`,
  contract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
}
