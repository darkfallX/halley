import { evidenceKey } from '../../../../config/testnet/manifest.json'
import { evidenceKey as publicKey } from '../../../../config/testnet/public.json'

export type Files = Record<string, string>
export type Verdict = 'good' | 'changed' | 'missing' | 'extra'
/** One folder of signed files. A Full Orbit has one of its own, and one for each part. */
export type Signed = {
  folder: string /** Whose signature it is. Null if it is nobody's that we know. */
  signature: string | null
  files: Record<string, Verdict>
}
export type Signer = { name: string; key: string }
/** The copy that made the addresses in the code, and the one behind our public link. Each signs with a key of its own. */
export const HALLEY: Signer[] = [evidenceKey, publicKey].map(key => ({ name: 'Halley', key }))
/** A transaction that a file mentions, and what the file says about it. */
export type Claim = {
  network: 'testnet' | 'arc-testnet'
  hash: string
  ledger: number | null /** Null: the file does not say. */
  ok: boolean | null
  from: string
  /** A contract's no: its code, and its answer word for word. Null if the file holds no words, because then we cannot check the code. */
  refused: { code: number; words: string } | null
}
export type Looked = 'agrees' | 'differs' | 'not found' | 'no answer'

/** The same text for the same data, whatever order its fields came in. Must match packages/domain/src/canonical.ts. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  const fields = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
  return `{${fields.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
}
const text = new TextEncoder()
const bytes = (base64: string) => Uint8Array.from(atob(base64), c => c.charCodeAt(0))
const hex = (data: Uint8Array) => [...data].map(b => b.toString(16).padStart(2, '0')).join('')
const print = async (data: Uint8Array<ArrayBuffer>) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
export const sha256 = (data: string) => print(text.encode(data))

/** Checks every signature and every file against the keys that are built into this page, never the one in the files. */
export async function checkFiles(files: Files, signers: Signer[] = HALLEY): Promise<Signed[]> {
  const keys = await Promise.all(
    signers.map(async ({ name, key }) => ({ name, key: await crypto.subtle.importKey('spki', bytes(key), 'Ed25519', false, ['verify']) })),
  )
  const folders = Object.keys(files)
    .filter(f => f === 'manifest.json' || f.endsWith('/manifest.json'))
    .map(f => f.slice(0, -'manifest.json'.length))
  return Promise.all(
    folders.map(async folder => {
      const inside = Object.keys(files)
        .filter(
          f =>
            f.startsWith(folder) &&
            !folders.some(other => other.length > folder.length && f.startsWith(other)) &&
            f !== `${folder}manifest.json`,
        )
        .map(f => f.slice(folder.length))
      try {
        const { signature, ...body } = JSON.parse(files[`${folder}manifest.json`]!) as { signature: string; files: Record<string, string> }
        const signed = text.encode(await sha256(`orbit/v1/manifest\n${canonical(body)}`))
        const matches = await Promise.all(keys.map(k => crypto.subtle.verify('Ed25519', k.key, bytes(signature), signed)))
        const verdicts: Record<string, Verdict> = {}
        for (const [name, hash] of Object.entries(body.files)) {
          const file = files[folder + name]
          verdicts[name] = file === undefined ? 'missing' : (await sha256(file)) === hash ? 'good' : 'changed'
        }
        for (const name of inside) verdicts[name] ??= 'extra'
        return { folder, signature: keys[matches.indexOf(true)]?.name ?? null, files: verdicts }
      } catch {
        return { folder, signature: null, files: Object.fromEntries(inside.map(name => [name, 'extra' as const])) }
      }
    }),
  )
}

/** Every transaction that the reports mention, once each. */
export function claims(files: Files): Claim[] {
  const found = new Map<string, Claim>()
  const walk = (value: unknown, from: string) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach(v => walk(v, from))
    const v = value as Record<string, unknown>
    if (typeof v.hash === 'string' && /^(0x)?[0-9a-f]{64}$/.test(v.hash)) {
      const old = found.get(v.hash)
      const ok =
        typeof v.ok === 'boolean' && 'network' in v
          ? v.ok
          : v.proof === 'failed on-chain'
            ? false
            : v.proof === 'settled' || v.proof === 'recorded refusal'
              ? true
              : null
      found.set(v.hash, {
        network: v.hash.startsWith('0x') ? 'arc-testnet' : 'testnet',
        hash: v.hash,
        ledger: typeof v.ledger === 'number' ? v.ledger : (old?.ledger ?? null),
        ok: ok ?? old?.ok ?? null,
        from: old?.from ?? from,
        refused: typeof v.words === 'string' ? { code: Number(v.code ?? v.found), words: v.words } : (old?.refused ?? null),
      })
    }
    for (const inner of Object.values(v)) walk(inner, from)
  }
  for (const [name, content] of Object.entries(files))
    if (/(^|\/)(report|journey|experiment)\.json$/.test(name)) walk(JSON.parse(content), name)
  return [...found.values()]
}

const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
/** `result`: what Stellar's ledger keeps of how it went. */
type Real = { ok: boolean; ledger: number; result?: string }
/** What the public record already told us. A settled transaction never changes. */
const known = new Map<string, Real>()
/** Asks the public record, straight from this browser. Halley is not asked. */
export async function lookUp(c: Claim, tries = 3): Promise<Looked> {
  for (let n = 1; n <= tries; n++) {
    try {
      const real = known.get(c.hash) ?? (c.network === 'testnet' ? await onStellar(c.hash) : await onArc(c.hash))
      if (real === 'busy') throw new Error('busy')
      if (real) known.set(c.hash, real)
      if (!real) return 'not found'
      if ((c.ok !== null && c.ok !== real.ok) || (c.ledger !== null && c.ledger !== real.ledger)) return 'differs'
      return !c.refused || (await saidNo(c.refused, real.result ?? '').catch(() => false)) ? 'agrees' : 'differs'
    } catch {
      if (n < tries) await pause(700 * n)
    }
  }
  return 'no answer'
}
/** How Stellar writes down ["Refused", code], up to the code. */
const REFUSED = '0000001000000001000000020000000f00000007526566757365640000000003'
/**
 * Stellar's servers forget what a contract answered after about a week. Its ledger keeps only a fingerprint of the answer, but for
 * good. So the words in the file must match that fingerprint, and must say no with this code.
 */
const saidNo = async ({ code, words }: { code: number; words: string }, result: string) =>
  hex(bytes(result)).includes(await print(bytes(words))) && hex(bytes(words)).startsWith(REFUSED + code.toString(16).padStart(8, '0'))

async function onStellar(hash: string): Promise<Real | null | 'busy'> {
  const answer = await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`, { signal: AbortSignal.timeout(20_000) })
  if (answer.status === 404) return null
  if (!answer.ok) return 'busy' as const
  const { successful, ledger, result_xdr } = (await answer.json()) as { successful: boolean; ledger: number; result_xdr: string }
  return { ok: successful, ledger, result: result_xdr }
}
/** Arc's own server forgets a transaction after about a week. The second one keeps them longer. */
const ARC = ['https://rpc.testnet.arc.io', 'https://arc-testnet.drpc.org']
async function onArc(hash: string): Promise<Real | null | 'busy'> {
  for (const server of ARC) {
    const real = await askArc(server, hash)
    if (real) return real
  }
  return null
}
async function askArc(server: string, hash: string): Promise<Real | null | 'busy'> {
  const answer = await fetch(server, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }),
  })
  if (!answer.ok) return 'busy' as const
  const { result, error } = (await answer.json()) as { result: { status: string; blockNumber: string } | null; error?: unknown }
  if (error) return 'busy' as const
  return result && { ok: result.status === '0x1', ledger: Number(result.blockNumber) }
}

/** Does the work a few at a time, and tells you about each as it ends. */
export async function inTurn<T, R>(list: T[], most: number, work: (item: T) => Promise<R>, each: (item: T, result: R) => void) {
  const queue = [...list]
  await Promise.all(
    Array.from({ length: most }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) each(item, await work(item))
    }),
  )
}
