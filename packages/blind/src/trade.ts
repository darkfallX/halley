import { BPS, mulDivCeil } from '@orbit/domain'
import type { Scene } from '@orbit/routes'
import { address, i128, intent, symbol, u64 } from '@orbit/stellar'
import { Address, Operation, xdr } from '@stellar/stellar-sdk'
import type { Copy } from './copy.ts'

export type Leg = 'A' | 'C'
/** People accept half a percent less than promised. So does the dollar. */
export const accept = (quote: bigint) => mulDivCeil(quote, BPS - 50n, BPS)

/** What a leg of the trip looks like to the finder: its places and their names. */
export function sceneOf(copy: Copy, leg: Leg, amount: bigint, owner = copy.carrier): Scene {
  const [dollar, euro] = [
    { name: 'dollar', id: copy.coins.usd },
    { name: 'euro', id: copy.coins.eur },
  ]
  const out = leg === 'A'
  return {
    guard: copy.guard,
    policy: copy.policy,
    route: out ? copy.routes.out : copy.routes.home,
    owner,
    pool: { name: `Pool ${leg}`, id: copy.pools[leg] },
    pays: out ? dollar : euro,
    gets: out ? euro : dollar,
    amount,
    pools: [
      { name: 'Pool A', id: copy.pools.A },
      { name: 'Pool C', id: copy.pools.C },
    ],
    prices: copy.prices.map((id, i) => ({ name: `Price ${i + 1}`, id })),
  }
}

export type Order = { scene: Scene; minOut: bigint; nonce: bigint; expires: number }

/** What the owner asks our guard for, in the guard's own words. */
export const orderOf = ({ scene: s, minOut, nonce, expires }: Order) =>
  intent({
    owner: s.owner,
    recipient: s.owner,
    route: s.route,
    revision: 1,
    venue: s.pool.id,
    token_in: s.pays.id,
    token_out: s.gets.id,
    amount_in: s.amount,
    min_out: minOut,
    nonce,
    expires_ledger: expires,
  })

type Step = { contract: string; method: string; args: xdr.ScVal[]; inside?: Step }
const permits = ({ contract, method, args, inside }: Step): xdr.SorobanAuthorizedInvocation =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: method, args }),
    ),
    subInvocations: inside ? [permits(inside)] : [],
  })

/** A trade through our guard, with exactly the permissions it needs. Usually a server works these out, by trying the trade first. */
export function throughGuard(order: Order): xdr.Operation {
  const { scene: s, minOut } = order
  const me = address(s.owner)
  const args = [orderOf(order)]
  const transfer = { contract: s.pays.id, method: 'transfer', args: [me, address(s.pool.id), i128(s.amount)] }
  const swap = { contract: s.pool.id, method: 'swap', args: [me, address(s.pays.id), i128(s.amount), i128(minOut), me], inside: transfer }
  const rootInvocation = permits({ contract: s.guard, method: 'execute_exact_in', args, inside: swap })
  return Operation.invokeContractFunction({
    contract: s.guard,
    function: 'execute_exact_in',
    args,
    auth: [new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation })],
  })
}

/** Where our guard keeps the receipt of a trade. Every trade has its own, so a call has to name it beforehand. */
export const receiptKey = (guard: string, owner: string, nonce: bigint) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(guard).toScAddress(),
      key: xdr.ScVal.scvVec([symbol('Receipt'), address(owner), u64(nonce)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  )
