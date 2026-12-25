import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { Keypair } from '@stellar/stellar-sdk'
import { stellar as chargeBuyer } from '@stellar/mpp/charge/client'
import { stellar as chargeSeller } from '@stellar/mpp/charge/server'
import { stellar as channelBuyer } from '@stellar/mpp/channel/client'
import { stellar as channelSeller } from '@stellar/mpp/channel/server'
import { Credential, Receipt, type Store } from 'mppx'
import { Mppx as Client } from 'mppx/client'
import { Mppx as Server } from 'mppx/server'

// Stellar's payment library needs an older Stellar toolkit than the rest of Halley, so it lives here alone. Only plain text goes in and out.
// That toolkit reaches the network in a way of its own. Through `fetch`, it is as patient with a bad connection as we are.
const toolkit = createRequire(createRequire(import.meta.url).resolve('@stellar/stellar-sdk'))
toolkit('axios').defaults.adapter = 'fetch'

const NETWORK = 'stellar:testnet'
/** The library gives up on a silent server after ten seconds. We wait as long as a lap does: once it took 73. */
const PATIENT = { simulationTimeoutMs: 180_000 }
/** One payment can still land for five minutes, and its answer comes after that. */
const LONGEST_ANSWER_MS = 360_000

/** Where the library remembers what was already used. It must survive a restart, and `update` must happen in one piece. */
export type Shelf = Store.AtomicStore
export type Promised = { /** For everything so far, not for this one alone. */ total: bigint; signature: string }

/** One payment, one answer. The buyer signs, and the library sends it and waits for it. */
export function counter(o: { seller: string; coin: string; price: string; shelf: Shelf; rpc: string }) {
  const mpp = Server.create({
    realm: 'halley',
    secretKey: randomBytes(32).toString('hex'),
    methods: [chargeSeller.charge({ recipient: o.seller, currency: o.coin, network: NETWORK, rpcUrl: o.rpc, store: o.shelf, ...PATIENT })],
  })
  return async (request: Request, answer: unknown): Promise<Response> => {
    const result = await mpp.charge({ amount: o.price, description: 'The newest look at the real network' })(request)
    return result.status === 402 ? result.challenge : result.withReceipt(Response.json(answer))
  }
}

/**
 * A tab on one payment channel. Each answer needs a new signed promise for the total so far. Nothing is sent until the tab is closed.
 *
 * The library's own look at the channel is switched off, and `inChannel` takes its place. Version 0.7.1 needs toolkit 15.1.0,
 * which cannot read the test network's newest ledgers ("unknown StellarValueType member for value 3"), so with that look
 * switched on it turns every honest promise away. Stellar has fixed this in its source (stellar-mpp-sdk pull request 102),
 * but not in a release yet. When it is released, go back to the library's own look.
 */
export function tab(o: { channel: string; buyerKey: string; seller: string; coin: string; price: string; shelf: Shelf; rpc: string }) {
  const mpp = Server.create({
    realm: 'halley',
    secretKey: randomBytes(32).toString('hex'),
    methods: [
      channelSeller.channel({
        channel: o.channel,
        commitmentKey: o.buyerKey,
        recipient: o.seller,
        currency: o.coin,
        network: NETWORK,
        rpcUrl: o.rpc,
        store: o.shelf,
        checkOnChainState: false,
        ...PATIENT,
      }),
    ],
  })
  const sell = mpp.channel({ amount: o.price, description: 'One look at the real network' })
  /** `keep` must save the promise before the answer goes out: without it the seller could not collect. */
  return async (
    request: Request,
    answer: unknown,
    keep: (promise: Promised) => Promise<void>,
    inChannel: () => Promise<bigint>,
  ): Promise<Response> => {
    const promise = promiseIn(request)
    // Without a promise the library only ever names its terms.
    const asked = promise && promise.total > (await inChannel()) ? new Request(request.url) : request
    const result = await sell(asked)
    if (result.status === 402) return result.challenge
    await keep(promise!)
    return result.withReceipt(Response.json(answer))
  }
}
function promiseIn(request: Request): Promised | null {
  try {
    const { amount, signature } = Credential.fromRequest<{ amount: string; signature: string }>(request).payload
    return { total: BigInt(amount), signature }
  } catch {
    return null
  }
}
/** Stops a tab from taking more promises, just before it is closed. */
export const stopTab = (shelf: Shelf, channel: string) => shelf.put(`stellar:channel:settling:${channel}`, { at: new Date().toISOString() })

const ask = (url: string, authorization?: string) =>
  fetch(url, { headers: authorization ? { authorization } : {}, signal: AbortSignal.timeout(LONGEST_ANSWER_MS) })
const terms = async (url: string) => {
  const response = await ask(url)
  if (response.status !== 402)
    throw new Error(`expected to be asked for money, and got ${response.status}: ${(await response.text()).slice(0, 200)}`)
  return response
}
export type Bought = {
  status: number
  body: Record<string, unknown> /** The library's receipt. For a single payment this is the transaction. */
  reference: string | null /** What was sent, so that a test can send it again. */
  sent: string
}
async function send(url: string, sent: string): Promise<Bought> {
  const response = await ask(url, sent)
  return {
    status: response.status,
    body: (await response.json().catch(() => ({}))) as Record<string, unknown>,
    reference: response.ok ? Receipt.fromResponse(response).reference : null,
    sent,
  }
}

export async function payOnce(url: string, secret: string, rpc: string): Promise<Bought> {
  const client = Client.create({
    polyfill: false,
    methods: [chargeBuyer.charge({ keypair: Keypair.fromSecret(secret), rpcUrl: rpc, mode: 'pull' })],
  })
  return send(url, await client.createCredential(await terms(url)))
}

/** The buyer's side of a tab. It signs only for its own channel, and counts for itself instead of believing the seller. */
export class Tab {
  readonly #url: string
  readonly #client
  /** The total signed so far. Keep it: it is all that a buyer needs to carry on after losing the connection. */
  signed: bigint
  constructor(o: { url: string; channel: string; secret: string; rpc: string; signed?: bigint }) {
    this.#url = o.url
    this.signed = o.signed ?? 0n
    this.#client = Client.create({
      polyfill: false,
      methods: [
        channelBuyer.channel({
          commitmentKey: Keypair.fromSecret(o.secret),
          allowedChannels: [o.channel],
          network: NETWORK,
          rpcUrl: o.rpc,
          ...PATIENT,
        }),
      ],
    })
  }
  async next(price: bigint) {
    const total = this.signed + price
    const answer = await this.promise(total)
    if (answer.status === 200) this.signed = total
    return answer
  }
  /** Signs for any total, even a wrong one. */
  async promise(total: bigint) {
    return send(this.#url, await this.#client.createCredential(await terms(this.#url), { cumulativeAmount: total.toString() }))
  }
  again = (sent: string) => send(this.#url, sent)
}
