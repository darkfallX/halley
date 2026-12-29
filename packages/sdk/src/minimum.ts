import type { SwapPlace } from './swaps.ts'

/**
 * Raises the least that a swap may bring, inside a payment that nobody has signed yet. Apps set that number from the pool's own
 * offer, so a pool that pays badly also sets a low bar. Everything else in the payment stays the same, byte for byte, and Stellar
 * itself then cancels the swap when the pool pays less. It needs no library, no key and no server: it only reads and writes bytes.
 */
export type SwapCoin = 'USDC' | 'EURC' | 'XLM'
export type SwapInside = {
  place: SwapPlace | "Stellar's own exchange"
  from: SwapCoin
  to: SwapCoin
  /** Whole base units, 7 decimals. */
  paid: string
  /** The least that the payment takes now. */
  minimum: string
  /** Somebody signed it already. Any change makes those signatures worthless, so it has to be signed again. */
  signed: boolean
}
/** This is not a swap that we can read for certain. Then nothing is changed. */
export class CannotRead extends Error {}

type Known = { coins: Record<string, SwapCoin>; routers: Record<string, SwapPlace> }
/** Contracts and issuers by their 32 bytes, on the real network and on the test network. */
const KNOWN: Known = {
  coins: {
    native: 'XLM',
    // On the real network
    '55534443:3b9911380efe988ba0a8900eb1cfe44f366f7dbe946bed077240f7f624df15c5': 'USDC',
    '45555243:cf4f5a26e2090bb3adcf02c7a9d73dbfe6659cc690461475b86437fa49c71136': 'EURC',
    adefce59aee52968f76061d494c2525b75659fa4296a65f499ef29e56477e496: 'USDC',
    e6a7d9eb7523006a469aa7483ad1107247443c0d82e62763de670848c4e97c90: 'EURC',
    '25b4fcd859aec2fa6348438c489b3c3c10c98b6d21be4fd3cb30cb68953ef977': 'XLM',
    // On the test network
    '55534443:423e7d05f2ecafbfec192b215a3f1be96aedb8d8e70254abe3413e0207de56b2': 'USDC',
    '45555243:770f4079c4cf69fc9d7d65bb7cb49f4d50145d54b252adf4d74cefd662db59ac': 'EURC',
    '5045cd5ec0729a768fd5ad02505852df4f028dce830e5ac52209ba48483b2f01': 'USDC',
    a941b39be0599662d81a2672dce3622b33187e9e91da29b7e864bbaedf3d63c6: 'EURC',
    d7928b72c2703ccfeaf7eb9ff4ef4d504a55a8b979fc9b450ea2c842b4d1ce61: 'XLM',
  },
  routers: {
    '0dd5c710ea6a4a23b32207fd130eadf9c9ce899f4308e93e4ffe53fbaf108a04': 'Soroswap',
    '6033b4250e704e314fb064973d185db922cae0bd272ba5bff19aac570f12ac2f': 'Aquarius',
    // On the test network
    '9341f7a037add3811d5c6ad5009db0dfdb9b21a0e5db3668a8e9f76bdca6724f': 'Soroswap',
    '4459c24f18408cfa3e7a60a942ca6aac7d4115da389fea47b050ad80718819d0': 'Aquarius',
  },
}

/** Where in the bytes the least stands, and how it is written there. */
type Spot = { at: number; size: 8 | 16 }
type Seen = SwapInside & { spots: Spot[]; start: number; end: number; signedInside: boolean }

/** Reads Stellar's own way of writing a payment down (XDR), from front to back. It stops at anything it does not know. */
class Reader {
  readonly bytes: Uint8Array
  readonly #view: DataView
  at = 0
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  skip(size: number) {
    if (size < 0 || this.at + size > this.bytes.length) throw new CannotRead('it ends too early')
    this.at += size
  }
  u32() {
    this.skip(4)
    return this.#view.getUint32(this.at - 4)
  }
  u64() {
    this.skip(8)
    return this.#view.getBigUint64(this.at - 8)
  }
  /** A whole number of 128 bits. Below nothing makes no sense for an amount. */
  wide() {
    const [high, low] = [this.u64(), this.u64()]
    if (high >> 63n) throw new CannotRead('an amount is below zero')
    return (high << 64n) | low
  }
  hex(size: number) {
    this.skip(size)
    return hexOf(this.bytes.subarray(this.at - size, this.at))
  }
  text() {
    const size = this.u32()
    this.skip(size)
    const found = new TextDecoder().decode(this.bytes.subarray(this.at - size, this.at))
    this.skip(-size & 3)
    return found
  }
  many(work: () => void, most = 1_000) {
    const n = this.u32()
    if (n > most) throw new CannotRead('it is too long')
    for (let i = 0; i < n; i++) work()
  }
  maybe(work: () => void) {
    const there = this.u32()
    if (there > 1) throw new CannotRead('it makes no sense')
    if (there) work()
  }
  oneOf(kinds: Record<number, () => void>) {
    const work = kinds[this.u32()]
    if (!work) throw new CannotRead('it has a part that we do not know')
    work()
  }
}
const hexOf = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const nothing = () => {}

/** An account, also one with a number behind it. */
const account = (r: Reader) => r.oneOf({ 0: () => r.skip(32), 256: () => r.skip(40) })
const plainAccount = (r: Reader) => r.oneOf({ 0: () => r.skip(32) })

function asset(r: Reader): string {
  let found = ''
  r.oneOf({
    0: () => (found = 'native'),
    1: () => (found = classic(r, 4)),
    2: () => (found = classic(r, 12)),
  })
  return found
}
function classic(r: Reader, size: number) {
  const code = r.hex(size)
  if (r.u32() !== 0) throw new CannotRead('it has a part that we do not know')
  return `${code}:${r.hex(32)}`
}

/** An address in a contract call: an account or a contract, by its 32 bytes. */
function where(r: Reader): string {
  let found = ''
  r.oneOf({
    0: () => {
      if (r.u32() !== 0) throw new CannotRead('it has a part that we do not know')
      found = `account ${r.hex(32)}`
    },
    1: () => (found = r.hex(32)),
    2: () => (found = `muxed ${r.hex(40)}`),
    3: () => (found = `claimable ${r.hex(36)}`),
    4: () => (found = `pool ${r.hex(32)}`),
  })
  return found
}

/** One value in a contract call. Only what a swap needs is kept. */
type Value = { address?: string; wide?: bigint; at?: number; list?: Value[] }
function value(r: Reader, depth = 0): Value {
  if (depth > 20) throw new CannotRead('it is too deep')
  let found: Value = {}
  const wide = () => {
    const at = r.at
    found = { wide: r.wide(), at }
  }
  r.oneOf({
    0: () => r.skip(4), // yes or no
    1: nothing,
    3: () => r.skip(4),
    4: () => r.skip(4),
    5: () => r.skip(8),
    6: () => r.skip(8),
    7: () => r.skip(8),
    8: () => r.skip(8),
    9: wide,
    10: wide,
    11: () => r.skip(32),
    12: () => r.skip(32),
    13: () => r.text(),
    14: () => r.text(),
    15: () => r.text(),
    16: () =>
      r.maybe(() => {
        const list: Value[] = []
        r.many(() => list.push(value(r, depth + 1)))
        found = { list }
      }),
    17: () =>
      r.maybe(() =>
        r.many(() => {
          value(r, depth + 1)
          value(r, depth + 1)
        }),
      ),
    18: () => {
      found = { address: where(r) }
    },
  })
  return found
}

type Call = { contract: string; name: string; args: Value[] }
function call(r: Reader): Call {
  const [contract, name, args] = [where(r), r.text(), [] as Value[]]
  r.many(() => args.push(value(r)))
  return { contract, name, args }
}
/** What somebody allows in advance, with everything that it may set off. */
function allowed(r: Reader, calls: Call[], depth = 0) {
  if (depth > 20) throw new CannotRead('it is too deep')
  // Only calls. A payment that also puts up a contract is no plain swap.
  r.oneOf({ 0: () => calls.push(call(r)) })
  r.many(() => allowed(r, calls, depth + 1))
}

type Found = { place: SwapInside['place']; from?: string; to?: string; paid: bigint; minimum: bigint; spots: Spot[] }

/** The routers' swaps by name: which value is the amount, the least, and the coins. */
function routed({ contract, name, args }: Call, routers: Known['routers']): Found | null {
  const place = routers[contract]
  if (!place) return null
  const [paid, least, from, to] =
    {
      swap_exact_tokens_for_tokens: [args[0], args[1], args[2]?.list?.[0], args[2]?.list?.at(-1)],
      swap_chained: [args[3], args[4], args[2], args[1]?.list?.at(-1)?.list?.[2]],
      swap_split: [args[4], args[5], args[2], args[3]],
      swap: [args[5], args[6], args[2], args[3]],
    }[name] ?? []
  if (paid?.wide === undefined || least?.wide === undefined || !from?.address || !to?.address) return null
  return { place, from: from.address, to: to.address, paid: paid.wide, minimum: least.wide, spots: [{ at: least.at!, size: 16 }] }
}

function read(bytes: Uint8Array, known: Known): Seen {
  const r = new Reader(bytes)
  const start = inner(r)
  account(r)
  r.skip(4 + 8) // the fee, and the account's own number
  r.oneOf({
    0: nothing,
    1: () => r.skip(16),
    2: () => {
      r.maybe(() => r.skip(16))
      r.maybe(() => r.skip(8))
      r.maybe(() => r.skip(8))
      r.skip(8 + 4)
      r.many(() =>
        r.oneOf({
          0: () => r.skip(32),
          1: () => r.skip(32),
          2: () => r.skip(32),
          3: () => {
            r.skip(32)
            r.text()
          },
        }),
      )
    },
  })
  r.oneOf({ 0: nothing, 1: () => r.text(), 2: () => r.skip(8), 3: () => r.skip(32), 4: () => r.skip(32) })
  const swaps: Found[] = []
  let signedInside = false
  r.many(() => {
    r.maybe(() => account(r))
    r.oneOf({
      // A payment on Stellar's own exchange that says how much is sent.
      13: () => {
        const from = asset(r)
        const paid = r.u64()
        account(r)
        const to = asset(r)
        const at = r.at
        const minimum = r.u64()
        r.many(() => asset(r), 5)
        swaps.push({ place: "Stellar's own exchange", from, to, paid, minimum, spots: [{ at, size: 8 }] })
      },
      24: () => {
        const calls: Call[] = []
        r.oneOf({ 0: () => calls.push(call(r)) })
        const swap = routed(calls[0]!, known.routers)
        if (!swap) throw new CannotRead('it calls a contract that we do not know')
        const inside: Call[] = []
        r.many(() => {
          r.oneOf({
            0: nothing,
            1: () => {
              where(r)
              r.skip(8 + 4)
              const before = r.at
              value(r)
              signedInside ||= r.at - before > 4
            },
          })
          allowed(r, inside)
        })
        // What the payer allows names the same least, and both have to say the same.
        for (const again of inside.map(c => routed(c, known.routers))) {
          if (!again) continue
          if (again.minimum !== swap.minimum || again.paid !== swap.paid) throw new CannotRead('it allows something else than it does')
          swap.spots.push(...again.spots)
        }
        swaps.push(swap)
      },
    })
  }, 100)
  if (swaps.length !== 1) throw new CannotRead('it is not one swap alone')
  const swap = swaps[0]!
  // What a contract may read and write, and what that may cost. The least is not in there.
  r.oneOf({ 0: nothing, 1: () => resources(r) })
  const end = r.at
  let signatures = 0
  r.many(() => {
    r.skip(4)
    r.text()
    signatures++
  }, 20)
  if (start) {
    r.skip(4)
    r.many(() => {
      r.skip(4)
      r.text()
    }, 20)
  }
  if (r.at !== bytes.length) throw new CannotRead('something comes after it')
  const [from, to] = [swap.from, swap.to].map(coin => known.coins[coin!])
  if (!from || !to || from === to) throw new CannotRead('we only know USDC, EURC and XLM')
  return {
    place: swap.place,
    from,
    to,
    paid: `${swap.paid}`,
    minimum: `${swap.minimum}`,
    signed: signedInside || signatures > 0,
    spots: swap.spots,
    start,
    end,
    signedInside,
  }
}

/** Somebody else may pay the fee. Then the payer's own payment is wrapped in theirs. */
function inner(r: Reader): number {
  let start = 0
  const plain = () => {
    start = r.at - 4
  }
  const kind = r.bytes.length < 4 ? -1 : r.u32()
  r.at = 0
  if (kind !== 2 && kind !== 5) throw new CannotRead('it is not a Stellar payment')
  r.oneOf({
    2: plain,
    5: () => {
      account(r)
      r.skip(8)
      r.oneOf({ 2: plain })
    },
  })
  return start
}
function resources(r: Reader) {
  r.oneOf({ 0: nothing, 1: () => r.many(() => r.skip(4)) })
  for (const _ of ['read', 'write']) r.many(() => entry(r))
  r.skip(4 + 4 + 4 + 8)
}
/** The name of something that Stellar keeps. A swap touches accounts, trust lines, contract data and contract code. */
function entry(r: Reader) {
  r.oneOf({
    0: () => plainAccount(r),
    1: () => {
      plainAccount(r)
      asset(r)
    },
    6: () => {
      where(r)
      key(r)
      r.skip(4)
    },
    7: () => r.skip(32),
  })
}
/** Contract data can have a name that no call would use: the contract itself, its next number, or code that contracts share (CAP-85). */
function key(r: Reader) {
  const start = r.at
  const kind = r.u32()
  if (kind === 20) return
  if (kind === 21) return r.skip(8)
  if (kind === 22) return void r.text()
  r.at = start
  value(r)
}

/** What the payment swaps, and the least it takes. Throws `CannotRead` when that is not certain. */
export function swapInside(transaction: string, known: Known = KNOWN): SwapInside {
  const { place, from, to, paid, minimum, signed } = read(bytesOf(transaction), known)
  return { place, from, to, paid, minimum, signed }
}

/**
 * The same payment with a higher least, and without signatures. A least that is as high already stays: it is never lowered.
 * When somebody else pays the fee, this gives back the payer's own payment, and the other one has to be wrapped around it again.
 */
export function raiseMinimum(transaction: string, least: string | bigint, known: Known = KNOWN): string {
  const bytes = bytesOf(transaction)
  const { spots, start, end, minimum, signedInside } = read(bytes, known)
  const wanted = BigInt(least)
  if (wanted <= BigInt(minimum)) return transaction
  if (signedInside) throw new CannotRead('a part of it is signed already')
  if (wanted >> 63n) throw new RangeError('that is more than Stellar can hold')
  const unsigned = new Uint8Array(end - start + 4) // four zeros: no signatures
  unsigned.set(bytes.subarray(start, end))
  const view = new DataView(unsigned.buffer)
  for (const { at, size } of spots) {
    if (size === 16) view.setBigUint64(at - start, 0n)
    view.setBigUint64(at - start + size - 8, wanted)
  }
  const raised = textOf(unsigned)
  // It is read again before anybody signs it. Only the least may be different.
  const [before, after] = [swapInside(transaction, known), swapInside(raised, known)]
  if (JSON.stringify({ ...before, minimum: `${wanted}`, signed: false }) !== JSON.stringify(after))
    throw new Error('something else changed')
  return raised
}

function bytesOf(text: string): Uint8Array {
  try {
    return Uint8Array.from(atob(text.trim().replace(/\s+/g, '')), c => c.charCodeAt(0))
  } catch {
    throw new CannotRead('it is not a Stellar payment')
  }
}
const textOf = (bytes: Uint8Array) => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''))
export type { Known as KnownSwaps }
