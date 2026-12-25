import type { Keypair } from '@stellar/stellar-sdk'
import { Operation, Address, StrKey } from '@stellar/stellar-sdk'
import type { Store } from '@orbit/db'
import { type Chain, Refused, address, bytes, call, i128, u32 } from '@orbit/stellar'
import type { Shelf, tab } from '@orbit/metered'
import { ONE, USDC, amount, asset, horizon } from './money.ts'

/** Stellar's one-way payment channel, from github.com/stellar-experimental/one-way-channel at 92a6c04. It has not been audited. */
export const CHANNEL_CODE = '53d78c2ea887f6dbe2d5f59b0ca2be06d4618a38f9b326b354345b52471602af'
export const LOOK_ONCE = ONE / 50n
export const LOOK_ON_TAB = ONE / 100n
/** A buyer who walks away must wait this long, about an hour, before taking the rest back. We collect well before that. */
export const WAIT = 720
const IDLE_MINUTES = 10

export const openTab = (buyer: string, buyerKey: string, seller: string, atoms: bigint) =>
  Operation.createCustomContract({
    address: new Address(buyer),
    wasmHash: Buffer.from(CHANNEL_CODE, 'hex'),
    constructorArgs: [
      address(USDC.contract),
      address(buyer),
      bytes(Buffer.from(StrKey.decodeEd25519PublicKey(buyerKey)).toString('hex')),
      address(seller),
      i128(atoms),
      u32(WAIT),
    ],
  })
export const closeTab = (channel: string, total: bigint, signature: string) => call(channel, 'close', i128(total), bytes(signature))

type LooksOptions = {
  store: Store
  chain: Chain
  seller: Keypair /** The newest look, or null when there is none. */
  newest: () => Promise<{ digest: string; body: unknown } | null>
}

/** The payment library is over two thousand files, so it is loaded only when somebody pays. */
export const paymentLibrary = () => import('@orbit/metered')

/** Sells single looks at the real network, and looks on a tab. */
export class Looks {
  readonly #o: LooksOptions
  readonly #shelf: Shelf
  #counter: Promise<(request: Request, answer: unknown) => Promise<Response>> | null = null
  readonly #tabs = new Map<string, Promise<ReturnType<typeof tab>>>()
  constructor(o: LooksOptions) {
    this.#o = o
    this.#shelf = o.store.shelf()
  }

  /** The account we are paid on must exist and be able to hold test USDC. Safe to repeat. */
  async open() {
    const { chain, seller } = this.#o
    const at = seller.publicKey()
    if (!(await horizon(`/accounts/${at}`))) await chain.fund(at)
    const canHold = await chain.balance(USDC.contract, at).then(
      () => true,
      (error: unknown) => {
        if (error instanceof Refused) return false
        throw error
      },
    )
    if (!canHold) await chain.sendClassic([seller], [Operation.changeTrust({ asset: asset(USDC) })])
  }

  /** Null means that there is nothing to sell right now, so nobody is charged. */
  async once(request: Request): Promise<Response | null> {
    const look = await this.#o.newest()
    if (!look) return null
    this.#counter ??= paymentLibrary().then(({ counter }) =>
      counter({
        seller: this.#o.seller.publicKey(),
        coin: USDC.contract,
        price: amount(LOOK_ONCE),
        shelf: this.#shelf,
        rpc: this.#o.chain.server.serverURL.toString(),
      }),
    )
    return (await this.#counter)(request, look)
  }
  async onTab(request: Request, channel: string): Promise<Response | null> {
    const look = await this.#o.newest()
    if (!look) return null
    let open = this.#tabs.get(channel)
    if (!open) {
      open = this.#check(channel)
      this.#tabs.set(channel, open)
      open.catch(() => this.#tabs.delete(channel))
    }
    return (await open)(
      request,
      look,
      async p => void (await this.#o.store.saveVoucher(channel, p.total, look.digest, p.signature)),
      () => this.#held(channel),
    )
  }
  /** What we could still collect. Nothing, once the buyer has begun to take it back or the tab was closed. */
  async #held(channel: string): Promise<bigint> {
    const { chain } = this.#o
    const found = await chain.contract(channel)
    return !found || found.stored.CloseEffectiveAtLedger !== undefined ? 0n : chain.balance(USDC.contract, channel)
  }

  /** Anyone can hand us a contract, so we look at what it really is before trusting a promise on it. */
  async #check(channel: string) {
    const { chain, seller } = this.#o
    const found = await chain.contract(channel)
    if (found?.code !== CHANNEL_CODE) throw new Refused('that is not the payment channel we know')
    const { To, Token, CommitmentKey, RefundWaitingPeriod } = found.stored as {
      To: string
      Token: string
      CommitmentKey: Uint8Array
      RefundWaitingPeriod: number
    }
    if (To !== seller.publicKey() || Token !== USDC.contract) throw new Refused('that channel does not pay us in test USDC')
    if (RefundWaitingPeriod < WAIT) throw new Refused(`that channel lets the money leave too soon. We need ${WAIT} ledgers`)
    return (await paymentLibrary()).tab({
      channel,
      buyerKey: StrKey.encodeEd25519PublicKey(Buffer.from(CommitmentKey)),
      seller: To,
      coin: Token,
      price: amount(LOOK_ON_TAB),
      shelf: this.#shelf,
      rpc: chain.server.serverURL.toString(),
    })
  }

  /** The best promise we hold, and no more from now on. */
  async stop(channel: string) {
    await (await paymentLibrary()).stopTab(this.#shelf, channel)
    this.#tabs.delete(channel)
    const last = (await this.#o.store.vouchers(channel)).at(-1)
    return last ? { total: BigInt(last.total), signature: last.signature } : null
  }

  async state(channel: string) {
    const promises = await this.#o.store.vouchers(channel)
    return {
      channel,
      readings: promises.length,
      promised: amount(BigInt(promises.at(-1)?.total ?? 0)),
      closed: await this.#o.store.tabClosed(channel),
    }
  }

  /** Collects on tabs that nobody has used for a while, so that a buyer who vanished still gets the rest back. */
  async closeIdle(): Promise<number> {
    const { store, chain, seller } = this.#o
    let closed = 0
    for (const channel of await store.openTabs(IDLE_MINUTES)) {
      const last = (await this.stop(channel))!
      // It may have been closed just before a crash.
      if ((await chain.balance(USDC.contract, channel)) > 0n) await chain.send(seller, closeTab(channel, last.total, last.signature))
      await store.closedTab(channel)
      closed++
    }
    return closed
  }
}
