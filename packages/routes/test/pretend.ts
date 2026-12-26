import { scValToNative, type xdr } from '@stellar/stellar-sdk'
import { type Chain, NoAnswer, type Refused } from '@orbit/stellar'
import type { Manifest } from '../src/manifest.ts'

export const ONE = 10_000_000n
const [OUT_PAYS, HOME_PAYS] = [9_930_000n, 9_900_000n]
/** `asks` is a trade that is only to be judged, and must be refused. */
type Order = { owner: string; route: string; amount_in: bigint; nonce: bigint; asks: boolean }
/** What happens to one payment: it lands, it never does, or it lands and we never hear of it. After "cut", our server is gone. */
export type Fate = 'lands' | 'cut before it lands' | 'cut after it lands'

/** Stellar, which goes on when our server stops: two coins, the guard's receipts, and every payment it ever ran. */
export function pretendStellar(manifest: Manifest, ...fates: Fate[]) {
  const held = { ODUSD: 1_000n * ONE, ODEUR: 0n }
  const receipts: object[] = []
  const ran = new Map<string, object>()
  const world = { held, receipts, sent: [] as string[], no: null as Refused | null, silent: false }
  const orderIn = ({ body }: xdr.Operation) => {
    const called = body.type === 'invokeHostFunction' ? body.invokeHostFunctionOp.hostFunction : null
    if (called?.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a trade')
    const { functionName, args } = called.invokeContract
    return { ...scValToNative(args[0]!), asks: String(functionName) === 'check_and_record' } as Order
  }
  const chain = {
    ledger: async () => 100 + ran.size,
    balance: async (token: string) => held[token === manifest.assets.ODUSD ? 'ODUSD' : 'ODEUR'],
    read: async (contract: string, method: string) => {
      if (method === 'active_policy') return [1, null]
      if (method === 'next_nonce') return BigInt(receipts.length)
      if (method === 'receipt') return receipts.at(-1) ?? null
      if (method === 'preview') return { floor_out: 1n }
      return contract === manifest.pools.A ? OUT_PAYS : HOME_PAYS
    },
    readTogether: async () => Promise.reject(new NoAnswer('nobody answers')),
    simulate: async (_: string, operation: xdr.Operation) => {
      if (world.no) throw world.no
      return orderIn(operation)
    },
    sign: (order: Order) => ({ hash: `${order.route} ${order.nonce} ${world.sent.length} ${Math.random()}`, validUntil: 1, bytes: order }),
    submit: async ({ hash, bytes: order }: { hash: string; bytes: Order }) => {
      if (order.asks) return { status: 'success', hash, ledger: 101 + ran.size, feePaid: 100n, value: ['Refused', 14] }
      world.sent.push(order.route)
      const fate = fates.shift() ?? 'lands'
      if (fate !== 'cut before it lands') {
        if (order.nonce !== BigInt(receipts.length)) throw new Error('the guard takes each number once')
        const [debit, credit] = [order.amount_in, order.route === 'OUT' ? OUT_PAYS : HOME_PAYS]
        held.ODUSD += order.route === 'OUT' ? -debit : credit
        held.ODEUR += order.route === 'OUT' ? credit : -debit
        receipts.push({ route: order.route, debit, credit, floor_out: 1n })
        ran.set(hash, { status: 'success', hash, ledger: 101 + ran.size, feePaid: 100n, value: receipts.at(-1) })
      }
      return fate === 'lands' ? ran.get(hash) : new Promise(() => {}) // our server never gets to read the answer
    },
    settle: async (hash: string) => {
      if (world.silent) throw new NoAnswer('nobody answers')
      return ran.get(hash) ?? { status: 'expired', hash }
    },
  }
  return Object.assign(world, { chain: chain as unknown as Chain })
}
