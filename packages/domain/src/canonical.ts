import { createHash } from 'node:crypto'

/**
 * One value, one text: keys sorted, no spaces. Fractions and `undefined` throw,
 * so a digest can never depend on how a float happened to print.
 */
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' && Number.isSafeInteger(value)) return Object.is(value, -0) ? '0' : String(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const fields = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${fields.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  throw new TypeError(`cannot be hashed: ${typeof value}`)
}

export const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')

/** `domain` keeps a plan's digest from ever matching, say, a policy's. */
export const digest = (domain: string, value: unknown) => sha256(`orbit/v1/${domain}\n${canonical(value)}`)
