import { lookup as resolve } from 'node:dns/promises'
import { request as plain } from 'node:http'
import { request as secure } from 'node:https'
import { BlockList, isIP } from 'node:net'

export class NotAllowed extends Error {}

/** Every range that is not the public internet. A server that sends to addresses given by strangers must never reach these. */
const inside = new BlockList()
for (const range of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
]) {
  const [net, bits] = range.split('/')
  inside.addSubnet(net!, Number(bits), 'ipv4')
}
/** For the newer kind of address it is the other way round: only the public part is allowed, minus what tunnels to the old kind. */
const open6 = new BlockList()
open6.addSubnet('2000::', 3, 'ipv6')
const tunnels = new BlockList()
for (const [net, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  tunnels.addSubnet(net, bits, 'ipv6')

export function isPublic(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return !inside.check(ip, 'ipv4')
  return kind === 6 && open6.check(ip, 'ipv6') && !tunnels.check(ip, 'ipv6')
}

export type Look = (host: string) => Promise<string[]>
const everyAddress: Look = async host => (await resolve(host, { all: true })).map(a => a.address)
/** `local` is for trying alerts out on your own computer. It is never set on a public server. */
export type Allow = { local?: boolean; look?: Look; timeout?: number }

export async function checkAddress(text: string, o: Allow = {}): Promise<{ url: URL; ip: string }> {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new NotAllowed('that is not a web address')
  }
  if (url.username || url.password) throw new NotAllowed('leave names and passwords out of the address')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (o.local && url.protocol === 'http:' && host === '127.0.0.1') return { url, ip: host }
  if (url.protocol !== 'https:' || url.port) throw new NotAllowed('use an https address, on the usual port')
  const found = isIP(host) ? [host] : await (o.look ?? everyAddress)(host).catch(() => [])
  // One private answer among several is enough to refuse.
  if (!found.length || !found.every(isPublic)) throw new NotAllowed('that address cannot be reached from the public internet')
  return { url, ip: found[0]! }
}

const MOST = 4_096
/**
 * Sends once. It goes to the very address that was checked, so the name cannot point somewhere else in between, and
 * it never follows a redirect.
 */
export async function post(
  text: string,
  headers: Record<string, string>,
  body: string,
  o: Allow = {},
): Promise<{ status: number; body: string }> {
  const { url, ip } = await checkAddress(text, o)
  const timeout = o.timeout ?? 5_000
  return new Promise((done, fail) => {
    const make = url.protocol === 'https:' ? secure : plain
    const request = make(
      url,
      {
        method: 'POST',
        agent: false,
        signal: AbortSignal.timeout(timeout),
        headers: {
          ...headers,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'user-agent': 'halley-alerts',
        },
        lookup: (_host, options, answer) => {
          const family = isIP(ip)
          if (options.all)
            (answer as unknown as (e: null, all: { address: string; family: number }[]) => void)(null, [{ address: ip, family }])
          else answer(null, ip, family)
        },
      },
      response => {
        let [said, size] = ['', 0]
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => {
          size += chunk.length
          if (size <= MOST) return void (said += chunk)
          fail(new Error('the answer was too long'))
          request.destroy()
        })
        response.on('end', () => done({ status: response.statusCode ?? 0, body: said }))
        response.on('error', fail)
      },
    )
    request.on('error', fail)
    request.end(body)
  })
}
