import { mulDivFloor, sha256 } from '@orbit/domain'
import { Asset, Networks, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk'
import { type Closed, hex } from './archive.ts'
import type { Fact, Holds, Loss, Offer, Stable, Swap } from './facts.ts'
import { EMPTIED, STABLE_CODE, ranOut } from './stable.ts'

export const PRICE = 10n ** 14n
export const USDC = new Asset('USDC', 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN')
export const USTRY = new Asset('USTRY', 'GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC')
export const BLND = new Asset('BLND', 'GDJEHTBE6ZHUXSWFI642DCGLUOECLHPF3KSXHPXTSTJ7E3JF6MQ5EZYY')
const contractOf = (a: Asset) => a.contractId(Networks.PUBLIC)
export const REFLECTOR = 'CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M'
export const YIELDBLOX = 'CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS'
export const COMET = 'CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM'

const idOf = (contract: string) => Uint8Array.from(StrKey.decodeContract(contract))
export const MARKS = {
  february: [Buffer.from('USTRY'), idOf(REFLECTOR), idOf(YIELDBLOX)],
  august: [Buffer.from('BLND'), idOf(COMET)],
  december: [Buffer.from(STABLE_CODE, 'hex')],
}

export type Reading = { facts: Fact[]; losses: Loss[]; opening: Fact[] }
type Where = { at: number; ledger: number; tx: string }
type Data = { contract: string; key: unknown; value: unknown; instance: boolean }

function* operations(closed: Closed) {
  for (const t of closed.transactions) {
    const outcome = t.result.result.result
    const results = outcome.type === 'txSuccess' ? outcome.results : outcome.type === 'txFeeBumpInnerSuccess' ? innerResults(outcome) : null
    if (!results || t.txApplyProcessing.type !== 'v4') continue
    const where = { at: closed.at, ledger: closed.ledger, tx: hex(t.result.transactionHash) }
    const answer = t.txApplyProcessing.v4.sorobanMeta?.returnValue
    for (const [i, operation] of t.txApplyProcessing.v4.operations.entries()) yield { where, operation, result: results[i], answer }
  }
}
function innerResults(outcome: Extract<xdr.TransactionResultResult, { type: 'txFeeBumpInnerSuccess' }>) {
  const inner = outcome.innerResultPair.result.result
  return inner.type === 'txSuccess' ? inner.results : null
}

/** Every trade of this coin against USDC, whichever way round it was. */
function tradesOf(coin: Asset, where: Where, result: xdr.OperationResult | undefined): Fact[] {
  if (result?.type !== 'opInner') return []
  const { tr } = result
  const claims =
    tr.type === 'manageBuyOffer' && tr.manageBuyOfferResult.type === 'manageBuyOfferSuccess'
      ? tr.manageBuyOfferResult.success.offersClaimed
      : tr.type === 'manageSellOffer' && tr.manageSellOfferResult.type === 'manageSellOfferSuccess'
        ? tr.manageSellOfferResult.success.offersClaimed
        : tr.type === 'createPassiveSellOffer' && tr.createPassiveSellOfferResult.type === 'manageSellOfferSuccess'
          ? tr.createPassiveSellOfferResult.success.offersClaimed
          : tr.type === 'pathPaymentStrictSend' && tr.pathPaymentStrictSendResult.type === 'pathPaymentStrictSendSuccess'
            ? tr.pathPaymentStrictSendResult.success.offers
            : tr.type === 'pathPaymentStrictReceive' && tr.pathPaymentStrictReceiveResult.type === 'pathPaymentStrictReceiveSuccess'
              ? tr.pathPaymentStrictReceiveResult.success.offers
              : []
  return claims.flatMap(claim => {
    const c =
      claim.type === 'claimAtomTypeOrderBook' ? claim.orderBook : claim.type === 'claimAtomTypeLiquidityPool' ? claim.liquidityPool : null
    if (!c || c.amountSold <= 0n || c.amountBought <= 0n) return []
    const [sold, bought] = [Asset.fromOperation(c.assetSold), Asset.fromOperation(c.assetBought)]
    if (sold.equals(coin) && bought.equals(USDC))
      return [{ kind: 'trade', ...where, amount: `${c.amountSold}`, paid: `${c.amountBought}` } as const]
    if (sold.equals(USDC) && bought.equals(coin))
      return [{ kind: 'trade', ...where, amount: `${c.amountBought}`, paid: `${c.amountSold}` } as const]
    return []
  })
}

const entryOf = (c: xdr.LedgerEntryChange) =>
  c.type === 'ledgerEntryCreated'
    ? c.created
    : c.type === 'ledgerEntryUpdated'
      ? c.updated
      : c.type === 'ledgerEntryState'
        ? c.state
        : c.type === 'ledgerEntryRestored'
          ? c.restored
          : null

function offerOf(coin: Asset, where: Where, entry: xdr.LedgerEntry | null, gone = false): Offer | null {
  if (entry?.data.type !== 'offer') return null
  const o = entry.data.offer
  const [selling, buying] = [Asset.fromOperation(o.selling), Asset.fromOperation(o.buying)]
  const side = selling.equals(coin) && buying.equals(USDC) ? 'sell' : selling.equals(USDC) && buying.equals(coin) ? 'buy' : null
  if (!side) return null
  const [n, d] = [BigInt(o.price.n), BigInt(o.price.d)]
  return {
    kind: 'offer',
    ...where,
    id: `${o.offerId}`,
    side,
    amount: gone ? '0' : `${o.amount}`,
    price: `${side === 'sell' ? mulDivFloor(PRICE, n, d) : mulDivFloor(PRICE, d, n)}`,
  }
}

function dataOf(entry: xdr.LedgerEntry | null): Data | null {
  if (entry?.data.type !== 'contractData') return null
  const d = entry.data.contractData
  if (d.contract.type !== 'scAddressTypeContract') return null
  const contract = StrKey.encodeContract(Buffer.from(d.contract.contractId.value))
  const instance = d.key.type === 'scvLedgerKeyContractInstance'
  if (instance)
    return {
      contract,
      key: null,
      value: contract === REFLECTOR && d.val.type === 'scvContractInstance' ? d.val.instance.storage : null,
      instance,
    }
  return { contract, key: scValToNative(d.key), value: scValToNative(d.val), instance }
}

function eventsOf(operation: xdr.OperationMetaV2) {
  return operation.events.flatMap(e =>
    e.contractId && e.body.type === 'v0'
      ? [{ contract: StrKey.encodeContract(Buffer.from(e.contractId.value)), topics: e.body.v0.topics, data: e.body.v0.data }]
      : [],
  )
}

/**
 * The result of a contract call is a fingerprint of everything it announced, and the ledger's own fingerprint covers
 * that result. So amounts that a contract announced do not rest on the archive alone.
 */
function checkEvents(operation: xdr.OperationMetaV2, result: xdr.OperationResult | undefined, answer: xdr.ScVal | null | undefined) {
  const call = result?.type === 'opInner' && result.tr.type === 'invokeHostFunction' ? result.tr.invokeHostFunctionResult : null
  const said = answer && new xdr.InvokeHostFunctionSuccessPreImage({ returnValue: answer, events: operation.events })
  if (!said || call?.type !== 'invokeHostFunctionSuccess' || sha256(said.toXDR()) !== hex(call.success))
    throw new Error("what a contract announced does not match the network's record of it")
}

/** February: the USTRY market, Reflector's price for it, and what was borrowed from the YieldBlox pool. */
export class February {
  readonly #known = new Set<string>()
  readonly #start: number
  constructor(start: number) {
    this.#start = start
  }
  read(closed: Closed): Reading {
    const out: Reading = { facts: [], losses: [], opening: [] }
    for (const { where, operation, result } of operations(closed)) {
      out.facts.push(...tradesOf(USTRY, where, result))
      let before: xdr.LedgerEntry | null = null
      let place = -1
      const rounds: [bigint, bigint][] = []
      for (const change of operation.changes) {
        const entry = entryOf(change)
        const offer = offerOf(USTRY, where, change.type === 'ledgerEntryRemoved' ? before : entry, change.type === 'ledgerEntryRemoved')
        if (change.type === 'ledgerEntryState' && entry) {
          before = entry
          // First sight of an offer that was last touched before our record begins: it was there all along.
          if (offer && !this.#known.has(offer.id) && entry.lastModifiedLedgerSeq < this.#start)
            out.opening.push({ ...offer, ledger: entry.lastModifiedLedgerSeq, tx: '' })
          if (offer) this.#known.add(offer.id)
          continue
        }
        if (offer) {
          this.#known.add(offer.id)
          out.facts.push(offer)
        }
        const data = dataOf(entry)
        if (data?.contract !== REFLECTOR) continue
        if (data.instance) place = placeIn(data.value as xdr.ScMapEntry[] | null)
        else if (typeof data.key === 'bigint' && typeof data.value === 'bigint') rounds.push([data.key, data.value])
      }
      // Reflector files each price under its time and the coin's place in its list.
      for (const [key, price] of rounds)
        if (Number(key & 0xffffffffffffffffn) === place)
          out.facts.push({ kind: 'feed', ...where, round: Number((key >> 64n) / 1000n), price: `${price}` })
      for (const e of eventsOf(operation)) {
        if (e.contract !== YIELDBLOX) continue
        const [what, token] = e.topics.map(scValToNative) as [string, string]
        if (what !== 'borrow') continue
        const amount = `${(scValToNative(e.data) as bigint[])[0]}`
        out.losses.push({
          ...where,
          what: 'borrowed from the YieldBlox pool',
          usdc: token === contractOf(USDC) ? amount : '0',
          xlm: token === Asset.native().contractId(Networks.PUBLIC) ? amount : '0',
        })
      }
    }
    return out
  }
}
function placeIn(storage: xdr.ScMapEntry[] | null) {
  const list = storage?.find(s => s.key.type === 'scvString' && scValToNative(s.key) === 'assets')
  return list ? (scValToNative(list.val) as [string, string][]).findIndex(([, id]) => id === contractOf(USTRY)) : -1
}

/** August: what the Comet pool really held after each change, and BLND's price on Stellar's own exchange. */
export class August {
  #pool: Record<'usdc' | 'coin' | 'shares', bigint | null> = { usdc: null, coin: null, shares: null }
  #opened = false
  #last = 0
  read(closed: Closed): Reading {
    const out: Reading = { facts: [], losses: [], opening: [] }
    // Anything can have happened in a ledger we do not hold, so what we knew before it no longer counts.
    if (closed.ledger !== this.#last + 1) this.#pool = { usdc: null, coin: null, shares: null }
    this.#last = closed.ledger
    for (const { where, operation, result } of operations(closed)) {
      out.facts.push(...tradesOf(BLND, where, result))
      const before = { ...this.#pool }
      let changed = false
      for (const change of operation.changes) {
        const data = dataOf(entryOf(change))
        if (!data || data.instance || !Array.isArray(data.key)) continue
        const [name, owner] = data.key as [string, string?]
        const slot =
          data.contract === COMET && name === 'TotalShares'
            ? 'shares'
            : name !== 'Balance' || owner !== COMET
              ? null
              : data.contract === contractOf(USDC)
                ? 'usdc'
                : data.contract === contractOf(BLND)
                  ? 'coin'
                  : null
        if (!slot) continue
        const amount = slot === 'shares' ? (data.value as bigint) : (data.value as { amount: bigint }).amount
        if (change.type === 'ledgerEntryState') before[slot] = amount
        else {
          this.#pool[slot] = amount
          changed = true
        }
      }
      if (!changed) continue
      for (const slot of ['usdc', 'coin', 'shares'] as const) this.#pool[slot] ??= before[slot]
      const holds = (p: typeof before): Holds => ({
        usdc: p.usdc?.toString() ?? null,
        coin: p.coin?.toString() ?? null,
        shares: p.shares?.toString() ?? null,
      })
      if (!this.#opened) {
        out.opening.push({ kind: 'pool', ...where, ...holds(before), tx: '' })
        this.#opened = true
      }
      out.facts.push({ kind: 'pool', ...where, ...holds(this.#pool) })
      // The fault only shows when a coin is swapped for itself, which an honest trader has no reason to do.
      const swappedForItself = eventsOf(operation).some(e => {
        if (e.contract !== COMET || e.topics.map(scValToNative)[1] !== 'swap') return false
        const swap = scValToNative(e.data) as { token_in: string; token_out: string }
        return swap.token_in === swap.token_out
      })
      if (swappedForItself) {
        const taken = before.usdc !== null && this.#pool.usdc !== null ? before.usdc - this.#pool.usdc : 0n
        out.losses.push({ ...where, what: 'taken from the Comet pool', usdc: `${taken}`, xlm: '0', before: holds(before) })
      }
    }
    return out
  }
}

/** A pool of equal coins, if this is one. It keeps everything about itself in one entry, so every change shows all of it. */
function stableOf(where: Where, entry: xdr.LedgerEntry | null): Stable | null {
  if (entry?.data.type !== 'contractData') return null
  const { contract, val } = entry.data.contractData
  if (contract.type !== 'scAddressTypeContract' || val.type !== 'scvContractInstance') return null
  const { executable, storage } = val.instance
  if (executable.type !== 'contractExecutableWasm' || hex(executable.wasmHash) !== STABLE_CODE) return null
  const kept = (name: string) => {
    const found = storage?.find(s => (scValToNative(s.key) as string[])[0] === name)
    return found && scValToNative(found.val)
  }
  return {
    kind: 'stable',
    ...where,
    pool: StrKey.encodeContract(Buffer.from(contract.contractId.value)),
    coins: kept('Tokens'),
    decimals: kept('Decimals'),
    books: (kept('Reserves') as bigint[]).map(String),
    fee: kept('Fee'),
    a: `${kept('FutureA')}`,
    off: kept('IsKilledSwap') === true,
  }
}

/** December: every pool that runs the same code as the six that were emptied, each change to one, and each swap. */
export class December {
  readonly #known = new Set<string>()
  readonly #start: number
  constructor(start: number) {
    this.#start = start
  }
  read(closed: Closed): Reading {
    const out: Reading = { facts: [], losses: [], opening: [] }
    for (const { where, operation, result, answer } of operations(closed)) {
      // Each pool as it was, kept up to date while we go through what happened, and as it was when all was over.
      const [now, over] = [new Map<string, Stable>(), new Map<string, Stable>()]
      for (const change of operation.changes) {
        const entry = entryOf(change)
        const pool = stableOf(where, entry)
        if (!pool || !entry) continue
        if (change.type === 'ledgerEntryState') now.set(pool.pool, pool)
        else over.set(pool.pool, pool)
        // First sight of a pool that was last changed before our record begins: it was like this all along.
        if (!this.#known.has(pool.pool) && entry.lastModifiedLedgerSeq < this.#start)
          out.opening.push({ ...pool, ledger: entry.lastModifiedLedgerSeq, tx: '' })
        this.#known.add(pool.pool)
      }
      if (over.size) checkEvents(operation, result, answer)
      let swap: Swap | null = null
      for (const e of eventsOf(operation)) {
        const [before, after] = [now.get(e.contract), over.get(e.contract)]
        if (!before || !after) continue
        const [what, from, to] = e.topics.map(scValToNative) as [string, string, string]
        if (what === 'trade') {
          const [paid, got] = scValToNative(e.data) as bigint[]
          const [i, j] = [after.coins.indexOf(from), after.coins.indexOf(to)]
          swap = { kind: 'swap', ...where, pool: after.pool, from: i, to: j, paid: `${paid}`, got: `${got}` }
        }
        if (what !== 'update_reserves') continue
        const next = { ...before, books: (scValToNative(e.data) as bigint[]).map(String) }
        const gone = ranOut(before.books, next.books)
        // Of an emptied pool we write down what left it, and nothing else.
        if (gone >= 0) out.losses.push(lossOf(where, before, next, gone))
        else if (swap) out.facts.push(swap)
        out.facts.push(next)
        now.set(after.pool, next)
        swap = null
      }
      // Whatever else changed, such as the switch.
      for (const pool of over.values()) if (JSON.stringify(now.get(pool.pool)) !== JSON.stringify(pool)) out.facts.push(pool)
    }
    return out
  }
}
function lossOf(where: Where, before: Stable, after: Stable, coin: number): Loss {
  const name = EMPTIED.find(p => p.id === before.pool)?.name
  if (!name) throw new Error(`the pool ${before.pool} ran out of a coin, and we have no name for it`)
  const amount = `${BigInt(before.books[coin]!) - BigInt(after.books[coin]!)}`
  return {
    ...where,
    what: `left the ${name} pool`,
    usdc: before.coins[coin] === contractOf(USDC) ? amount : '0',
    xlm: '0',
    emptied: { pool: before.pool, name, coin: name.split('/')[coin]!, decimals: before.decimals[coin]!, amount },
  }
}
