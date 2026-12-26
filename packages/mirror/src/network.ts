import { Account, Contract, StrKey, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk'
import { sha256 } from '@orbit/domain'
import { NoAnswer, SaidNo } from '@orbit/market'
import type { Watch } from './watch.ts'

/**
 * The only door to the real network. It holds no keys, and it can only ask these questions.
 * Sending a transaction is not on the list, so nothing built on this can move money.
 */
const QUESTIONS = ['getHealth', 'getNetwork', 'getLedgerEntries', 'simulateTransaction', 'getEvents'] as const
type Question = (typeof QUESTIONS)[number]
const PRICE_HOSTS = ['api.kraken.com', 'www.bitstamp.net', 'api.exchange.coinbase.com']

/** Too busy to answer right now. */
class TurnedAway extends NoAnswer {}

/** A fingerprint of one raw answer, so a saved observation can be matched to what was really received. */
export type Input = { from: string; sha256: string }
export type Provider = { url: string; ledger: number; ledgerAge: number; oldest: number }
type Rpc = Record<Question, unknown> & {
  getHealth: { latestLedger: number; oldestLedger: number; latestLedgerCloseTime: string }
  getNetwork: { passphrase: string }
  getLedgerEntries: { entries: { key: string; xdr: string }[]; latestLedger: number }
  simulateTransaction: { latestLedger: number; error?: string; results?: { xdr: string }[]; restorePreamble?: unknown }
  getEvents: { events: ChainEvent[]; cursor: string; latestLedger: number; oldestLedger: number }
}
export type ChainEvent = {
  id: string
  ledger: number
  ledgerClosedAt: string
  contractId: string
  txHash: string
  topic: string[]
  value: string
}

export class ReadOnlyNetwork {
  readonly watch: Watch
  /** Milliseconds, doubled for each try. */
  readonly patience: number
  readonly #fetch: typeof fetch
  readonly #known = new Set<string>()
  readonly #atOnce: number
  readonly #waiting: (() => void)[] = []
  #busy = 0
  constructor(watch: Watch, fetcher: typeof fetch = fetch, patience = 250, atOnce = 5) {
    this.watch = watch
    this.patience = patience
    this.#atOnce = atOnce
    this.#fetch = fetcher
  }

  /** The first provider that is really on this network and up to date. The others are backups. */
  async provider(now = Date.now()): Promise<{ provider: Provider; skipped: string[] }> {
    const skipped: string[] = []
    for (const url of this.watch.rpc) {
      try {
        if (!this.#known.has(url)) {
          const { passphrase } = await this.ask(url, 'getNetwork')
          if (passphrase !== this.watch.passphrase) throw new NoAnswer('it is on a different network')
          this.#known.add(url)
        }
        const health = await this.ask(url, 'getHealth')
        const ledgerAge = Math.round(now / 1000 - Number(health.latestLedgerCloseTime))
        if (!(Math.abs(ledgerAge) <= this.watch.limits.ledgerAgeSeconds)) throw new NoAnswer(`it is ${ledgerAge}s behind`)
        return { provider: { url, ledger: health.latestLedger, ledgerAge, oldest: health.oldestLedger }, skipped }
      } catch (error) {
        skipped.push(`${new URL(url).host}: ${(error as Error).message}`)
      }
    }
    throw new NoAnswer(`no provider is usable (${skipped.join('; ')})`)
  }

  /**
   * Has Stellar itself stopped? Only when Horizon's newest ledger is old by Horizon's own clock, a provider ends at that same
   * ledger, and nobody knows a newer one. So neither our clock nor somebody who fell behind can look like it.
   */
  async stopped(): Promise<{ ledger: number; closedAt: string } | null> {
    const { json, at } = await this.get(`${this.watch.horizon}/`)
    const said = json as { network_passphrase: string; history_latest_ledger: number; history_latest_ledger_closed_at: string }
    const [ledger, closedAt] = [said.history_latest_ledger, said.history_latest_ledger_closed_at]
    const age = (at - Date.parse(closedAt)) / 1_000
    if (said.network_passphrase !== this.watch.passphrase || !(age > this.watch.limits.ledgerAgeSeconds)) return null
    const keys = [new Contract(this.watch.assets.USDC.contract).getFootprint().toXDR('base64')]
    const newest = await Promise.all(
      this.watch.rpc.map(url =>
        this.ask(url, 'getLedgerEntries', { keys }).then(
          a => a.latestLedger,
          () => 0,
        ),
      ),
    )
    return Math.max(...newest) === ledger ? { ledger, closedAt } : null
  }

  async ask<Q extends Question>(url: string, question: Q, params?: object, inputs?: Input[]): Promise<Rpc[Q]> {
    if (!QUESTIONS.includes(question)) throw new Error(`"${question}" is not a read-only question`)
    if (!this.watch.rpc.includes(url)) throw new Error(`${url} is not an approved provider`)
    // Free providers turn us away when we ask too much at once, so wait our turn, and try again if we are.
    if (this.#busy >= this.#atOnce) await new Promise<void>(go => this.#waiting.push(go))
    else this.#busy++
    try {
      for (let tries = 1; ; tries++) {
        try {
          return await this.#askOnce(url, question, params, inputs)
        } catch (error) {
          if (!(error instanceof TurnedAway) || tries === 4) throw error
          await new Promise(done => setTimeout(done, this.patience * 2 ** tries))
        }
      }
    } finally {
      const next = this.#waiting.shift()
      if (next) next()
      else this.#busy--
    }
  }

  async #askOnce<Q extends Question>(url: string, question: Q, params?: object, inputs?: Input[]): Promise<Rpc[Q]> {
    const { json, sha256 } = await this.#request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: question, params }),
    })
    inputs?.push({ from: `${new URL(url).host} ${question}`, sha256 })
    const answer = json as { result?: Rpc[Q]; error?: { message?: string } }
    if (!answer.result)
      throw new (/queue full|retry later|too many|rate/i.test(answer.error?.message ?? '') ? TurnedAway : NoAnswer)(
        `${question} failed: ${answer.error?.message ?? 'empty answer'}`,
      )
    return answer.result
  }

  /** A plain web read, from Horizon or an exchange's public prices. */
  get(url: string) {
    const { host, protocol } = new URL(url)
    if (protocol !== 'https:' || (host !== new URL(this.watch.horizon).host && !PRICE_HOSTS.includes(host)))
      throw new Error(`${host} is not an approved source`)
    return this.#request(url, { method: 'GET' })
  }

  /** One consistent-enough look at the network, through one provider. */
  look(provider: Provider) {
    return new Look(this, provider)
  }

  async #request(url: string, init: RequestInit) {
    let answer: Response, text: string
    try {
      answer = await this.#fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12_000) })
      text = await answer.text()
    } catch (error) {
      throw new NoAnswer(`${new URL(url).host} did not answer: ${(error as Error).message}`)
    }
    if (!answer.ok) throw new (answer.status === 429 ? TurnedAway : NoAnswer)(`${new URL(url).host} answered ${answer.status}`)
    try {
      return {
        json: JSON.parse(text) as unknown,
        sha256: sha256(text),
        at: Date.parse(answer.headers.get('date') ?? '') || Date.now(),
        ledger: Number(answer.headers.get('latest-ledger')) || null,
      }
    } catch {
      throw new NoAnswer(`${new URL(url).host} sent something unreadable`)
    }
  }
}

/** One moment. Asking the same thing twice gives the first answer again, so every sum uses the same facts. */
export class Look {
  readonly provider: Provider
  readonly network: ReadOnlyNetwork
  /** Every ledger an answer came from. */
  readonly ledgers: number[]
  readonly inputs: Input[] = []
  /** Contracts with something in Stellar's archive. The next transaction brings it back by itself and pays a little for it. */
  readonly archived = new Set<string>()
  readonly #answers = new Map<string, Promise<unknown>>()
  constructor(network: ReadOnlyNetwork, provider: Provider) {
    this.network = network
    this.provider = provider
    this.ledgers = [provider.ledger]
  }

  get(url: string) {
    return this.#once(url, async () => {
      const answer = await this.network.get(url)
      this.inputs.push({ from: new URL(url).host + new URL(url).pathname, sha256: answer.sha256 })
      if (answer.ledger) this.ledgers.push(answer.ledger)
      return answer
    })
  }

  #once<T>(question: string, ask: () => Promise<T>): Promise<T> {
    if (!this.#answers.has(question)) this.#answers.set(question, ask())
    return this.#answers.get(question) as Promise<T>
  }

  /** Asks what a contract would answer. The request has no owner and no signature, so it could not be sent. */
  read(contract: string, method: string, ...args: xdr.ScVal[]): Promise<unknown> {
    return this.#once([contract, method, ...args.map(a => a.toXDR('base64'))].join(' '), () => this.#read(contract, method, args))
  }

  async #read(contract: string, method: string, args: xdr.ScVal[]): Promise<unknown> {
    const nobody = new Account(StrKey.encodeEd25519PublicKey(Buffer.alloc(32)), '0')
    const tx = new TransactionBuilder(nobody, { fee: '100', networkPassphrase: this.network.watch.passphrase })
      .addOperation(new Contract(contract).call(method, ...args))
      .setTimeout(60)
      .build()
    const answer = await this.network.ask(this.provider.url, 'simulateTransaction', { transaction: tx.toXDR() }, this.inputs)
    // Only the contract can say no. Any other error, such as the provider's own, tells us nothing about it.
    const no = /^HostError: (Error\(Contract, #\d+\))/.exec(answer.error ?? '')?.[1]
    if (answer.error && !no) throw new NoAnswer(`no usable answer to ${method}: ${answer.error.split('\n')[0]!.slice(0, 120)}`)
    this.ledgers.push(answer.latestLedger)
    if (no) throw new SaidNo(no)
    if (answer.restorePreamble) this.archived.add(contract)
    const value = answer.results?.[0]?.xdr
    if (!value) throw new NoAnswer(`${method} gave no result`)
    return scValToNative(xdr.ScVal.fromXDR(value, 'base64'))
  }

  /** Which of the contracts we watch run other code than the code we looked at, and which we found no code for. */
  codes(): Promise<{ changed: string[]; missing: string[] }> {
    return this.#once('code', async () => {
      const contracts = Object.entries(this.network.watch.contracts)
      const found = await this.code(contracts.map(([, c]) => c.id))
      const names = (which: (now: string | null | undefined, then: string) => boolean) =>
        contracts.filter(([, c]) => which(found[c.id], c.code)).map(([name]) => name)
      return { changed: names((now, then) => !!now && now !== then), missing: names(now => !now) }
    })
  }

  /** New code could answer anything, so we do not go by it. A check that failed is our own trouble, and is told as that. */
  async trust(...names: string[]) {
    const { changed } = await this.codes().catch(() => ({ changed: [] as string[] }))
    if (names.some(n => changed.includes(n))) throw new NoAnswer('its code has changed, and we have not checked the new code')
  }

  /** For an answer that somebody pays by: here a check that failed, or found nothing, means that we cannot tell. */
  async checked(...names: string[]) {
    if (!names.length) return
    const { missing } = await this.codes().catch(() => ({ missing: names }))
    if (names.some(n => missing.includes(n))) throw new NoAnswer('we could not check its code')
    await this.trust(...names)
  }

  /** The fingerprint of the code each contract runs now. */
  async code(contracts: string[]): Promise<Record<string, string | null>> {
    const keys = contracts.map(c => new Contract(c).getFootprint().toXDR('base64'))
    const { entries } = await this.network.ask(this.provider.url, 'getLedgerEntries', { keys }, this.inputs)
    return Object.fromEntries(
      contracts.map((contract, i) => {
        const entry = entries.find(e => e.key === keys[i])
        const data = entry && xdr.LedgerEntryData.fromXDR(entry.xdr, 'base64')
        const instance =
          data?.type === 'contractData' && data.contractData.val.type === 'scvContractInstance' ? data.contractData.val.instance : null
        // The last 32 bytes are the code's hash. A built-in token contract has none.
        return [contract, instance?.executable.type === 'contractExecutableWasm' ? instance.executable.toXDR('hex').slice(-64) : null]
      }),
    )
  }
}
