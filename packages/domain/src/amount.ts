/** Token amounts are whole base units. They are `bigint` in code and strings in JSON. */
export type Amount = { assetId: string; atoms: string; decimals: number }

export const BPS = 10_000n
const I128_MAX = (1n << 127n) - 1n

/** Reads a base-unit string. Rejects signs, leading zeros, decimals and anything over i128. */
export function parseAtoms(text: string): bigint {
  if (!/^(0|[1-9]\d{0,38})$/.test(text)) throw new RangeError(`not a whole base-unit amount: ${text}`)
  const value = BigInt(text)
  if (value > I128_MAX) throw new RangeError('amount is larger than i128')
  return value
}

/** "1.5" with 7 decimals becomes 15000000n. Extra precision is an error, never rounded. */
export function parseUnits(text: string, decimals: number): bigint {
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(text)
  const fraction = match?.[2] ?? ''
  if (!match || fraction.length > decimals) throw new RangeError(`not a valid amount with ${decimals} decimals: ${text}`)
  return parseAtoms(BigInt(match[1] + fraction.padEnd(decimals, '0')).toString())
}

export function formatUnits(atoms: bigint, decimals: number): string {
  const digits = (atoms < 0n ? -atoms : atoms).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  return `${atoms < 0n ? '-' : ''}${whole}${decimals ? '.' + digits.slice(-decimals) : ''}`
}

export function mulDivFloor(a: bigint, b: bigint, d: bigint): bigint {
  if (a < 0n || b < 0n || d <= 0n) throw new RangeError('amounts must be positive')
  return (a * b) / d
}

export function mulDivCeil(a: bigint, b: bigint, d: bigint): bigint {
  if (a < 0n || b < 0n || d <= 0n) throw new RangeError('amounts must be positive')
  return (a * b + d - 1n) / d
}

/** Same formula as `constant_product_out` in the contracts, where the fee is 0.30%. Rounds down. */
export function constantProductOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps = 30n): bigint {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) throw new RangeError('amounts must be positive')
  if (feeBps < 0n || feeBps >= BPS) throw new RangeError('the fee must be below 100%')
  const withFee = amountIn * (BPS - feeBps)
  return (withFee * reserveOut) / (reserveIn * BPS + withFee)
}

/** The smallest input that pays out at least this much. */
export function constantProductIn(amountOut: bigint, reserveIn: bigint, reserveOut: bigint, feeBps = 30n): bigint {
  if (amountOut <= 0n || reserveIn <= 0n || amountOut >= reserveOut) throw new RangeError('the pool cannot pay that')
  return mulDivCeil(amountOut * reserveIn, BPS, (reserveOut - amountOut) * (BPS - feeBps))
}

export function lapResult(deployed: bigint, returned: bigint) {
  return { principalDelta: returned - deployed, returnBps: mulDivFloor(returned, BPS, deployed) }
}
