import { NoAnswer, publicRecord } from './record.ts'
import { answerIn, wordsOf } from './words.ts'
import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'

export { ending, patient } from './patient.ts'

/** Everything here is bound to the test network. There is no setting that changes it. */
export const TESTNET = {
  name: 'testnet',
  passphrase: Networks.TESTNET,
  rpc: 'https://soroban-testnet.stellar.org',
  /** Another provider of the same network. It needs no key. */
  backupRpc: 'https://soroban-rpc.testnet.stellar.gateway.fm',
  horizon: 'https://horizon-testnet.stellar.org',
  friendbot: 'https://friendbot.stellar.org',
} as const

export { NoAnswer, isNoAnswer, publicRecord } from './record.ts'

/** The most we offer to be included, in stroops. Usually only 100 is charged, and this matters when the network is busy. */
const TOP_BID = '10000'

const RESEND_MS = 8_000

/** How long the network may take to pick up what we signed. After that it can never count, and a new one is safe. */
const GOOD_FOR_SECONDS = 60

/** One coin going from one owner to another. */
export type Move = { coin: string; from: string; to: string; amount: bigint }
/** What one contract answered another during a call. */
export type Answer = { by: string; method: string; value: unknown }
/** What happened inside a call, in order. When the call fails, Stellar undoes all of it, and still remembers it for about a week. */
export type Trip = { moves: Move[]; answers: Answer[] }

export class Refused extends Error {
  readonly code: number | undefined
  /** The contract that said no. Contracts use the same numbers for different things, so a code means nothing without it. */
  readonly by: string | undefined
  /** How far it had come by then. */
  readonly trip: Trip
  constructor(message: string, code?: number, by?: string, trip: Trip = { moves: [], answers: [] }) {
    super(message)
    this.code = code
    this.by = by
    this.trip = trip
  }
}

export type Question = [contract: string, method: string, ...args: xdr.ScVal[]]
export type Signed = { hash: string; validUntil: number; bytes: string }
/** `words`: what the contract answered, in the form that the ledger keeps a fingerprint of. See words.ts. */
export type Settled = { hash: string; ledger: number; value: unknown; feePaid: bigint; words?: string | undefined }
export type Outcome =
  | ({ status: 'success' } & Settled)
  | { status: 'failed'; hash: string; ledger: number; feePaid: bigint }
  | { status: 'expired'; hash: string }

/** A question that gets no answer within `limitMs` is asked again. Without that, one silent server can hold a dollar up for minutes. */
export async function connect(provider: string = TESTNET.rpc, limitMs = 15_000) {
  const server = new rpc.Server(provider, { timeout: limitMs, allowHttp: provider.startsWith('http://127.0.0.1:') })
  const found = (await retry(() => server.getNetwork(), AT_THE_START_MS)).passphrase
  if (found !== TESTNET.passphrase) throw new Error(`refusing to run: connected to "${found}", not the test network`)
  // Only our two public providers stand in for each other. A test's own server has to manage alone.
  const other = { [TESTNET.rpc]: TESTNET.backupRpc, [TESTNET.backupRpc]: TESTNET.rpc }[provider]
  return new Chain(server, other ? new rpc.Server(other, { timeout: limitMs }) : null)
}

export class Chain {
  readonly server: rpc.Server
  /** A second provider of the same network. It gets only what we have already signed and sent, when the first one seems to have lost it. */
  readonly #other: rpc.Server | null
  /** The last transaction each account is sending, so its sequence numbers never collide. */
  readonly #turns = new Map<string, Promise<unknown>>()
  /** The newest ledger we know something happened in. */
  #seen = 0
  constructor(server: rpc.Server, other: rpc.Server | null = null) {
    this.server = server
    this.#other = other
  }

  get seen() {
    return this.#seen
  }
  /** From now on, no answer older than this ledger is good enough. */
  notBefore(ledger: number) {
    this.#seen = Math.max(this.#seen, ledger)
  }

  /** One provider can be many machines, and some lag behind. An answer from before our own last transaction would be wrong, so ask again. */
  async #current<T extends { latestLedger: number }>(ask: () => Promise<T>): Promise<T> {
    for (let tries = 1; ; tries++) {
      const answer = await retry(ask)
      if (answer.latestLedger >= this.#seen) return answer
      if (tries === 60) throw new Error(`the provider is stuck at ledger ${answer.latestLedger}, and we need ${this.#seen}`)
      await sleep(700)
    }
  }

  /**
   * Runs a call without sending it. Only a contract can say no. When the server says that it could not look, that tells us nothing
   * about the contract, so we ask again.
   */
  async #tryOut(tx: Transaction) {
    const answer = await this.#current(async () => {
      const said = await this.server.simulateTransaction(tx)
      if (rpc.Api.isSimulationError(said) && !said.error.includes('HostError')) throw new TypeError(said.error)
      return said
    })
    if (rpc.Api.isSimulationError(answer)) throw refusal(answer.error, answer.events)
    return answer
  }

  async #account(id: string): Promise<Account> {
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrPublicKey() }))
    return retry(async () => {
      const entry = (await this.#current(() => this.server.getLedgerEntries(key))).entries[0]?.val
      if (entry?.type !== 'account') throw new Error(`there is no account ${id}`)
      return new Account(id, entry.value.seqNum.toString())
    })
  }

  async ledger() {
    return (await retry(() => this.server.getLatestLedger())).sequence
  }

  /** The number of the last transaction that counted from this account. It moves when anything at all is sent from it. */
  async numberOf(account: string): Promise<bigint> {
    return BigInt((await this.#account(account)).sequenceNumber())
  }

  /** Does the server say that it is well? This is what a status page asks. */
  async healthy() {
    return (await retry(() => this.server.getHealth())).status === 'healthy'
  }

  /** Test XLM from Stellar's own faucet. It is free, so asking twice does no harm. */
  async fund(address: string) {
    await retry(async () => {
      const answer = await fetch(`${TESTNET.friendbot}?addr=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(30_000) })
      if (!answer.ok && !/op_already_exists|already funded/.test(await answer.text())) throw new Error(`faucet refused: ${answer.status}`)
      return true
    })
    // The faucet answers before every server has heard of the new account.
    for (const until = Date.now() + 30_000; ; ) {
      const missing = await this.#account(address).then(
        () => null,
        (error: unknown) => error,
      )
      if (!missing) return this.notBefore(await this.ledger())
      if (missing instanceof NoAnswer || Date.now() > until) throw missing
    }
  }

  /** Asks the network what a call would do. Sends nothing. */
  async read(...question: Question): Promise<unknown> {
    return (await this.#ask(question)).value
  }

  /**
   * Asks several things about one and the same moment. Strangers use the same contracts, and every answer is about the newest ledger
   * that its server knew. So two answers can be about two moments, and then a difference between them means nothing.
   */
  async readTogether(...questions: Question[]): Promise<unknown[]> {
    for (let tries = 1; ; tries++) {
      const answers = await Promise.all(questions.map(q => this.#ask(q)))
      if (answers.every(a => a.ledger === answers[0]!.ledger)) return answers.map(a => a.value)
      if (tries === 20) throw new Error(`${questions.length} questions were never answered about the same ledger`)
      await sleep(300)
    }
  }

  /** Tries a call without sending it, and lists every coin that would move. What a contract says and what it does can differ. */
  async rehearse(...question: Question): Promise<{ value: unknown; moves: Move[] }> {
    const { value, events } = await this.#ask(question)
    return { value, moves: tripIn(events).moves }
  }

  async #ask([contract, method, ...args]: Question): Promise<{ value: unknown; ledger: number; events: xdr.DiagnosticEvent[] }> {
    const nobody = new Account(StrKey.encodeEd25519PublicKey(Buffer.alloc(32)), '0')
    const tx = this.#builder(nobody)
      .addOperation(new Contract(contract).call(method, ...args))
      .build()
    const answer = await this.#tryOut(tx)
    return { value: answer.result ? scValToNative(answer.result.retval) : undefined, ledger: answer.latestLedger, events: answer.events }
  }

  /** Works out the exact cost and permissions of a call. Signs and sends nothing. */
  async simulate(source: string, operation: xdr.Operation) {
    const draft = this.#builder(await this.#account(source))
      .addOperation(operation)
      .build()
    const answer = await this.#tryOut(draft)
    if (rpc.Api.isSimulationRestore(answer)) throw new Refused('some contract data is archived and must be restored first')
    return rpc.assembleTransaction(draft, { ...answer, transactionData: withRoom(answer.transactionData) }).build()
  }

  /**
   * A call like one that worked before, ready to sign, without asking anybody first whether it would work this time. Then the trip
   * itself is the test, and a "no" is written on Stellar. `instead` names the stored entries that differ, because a call has to say
   * beforehand everything it will touch.
   */
  async launch(
    source: string,
    before: Transaction,
    operation?: xdr.Operation,
    instead: [was: xdr.LedgerKey, is: xdr.LedgerKey][] = [],
  ): Promise<Transaction> {
    const was = before.toEnvelope()
    if (was.type !== 'envelopeTypeTx' || was.v1.tx.ext.type !== 'sorobanData') throw new Error('only a contract call can be repeated')
    const { resources, resourceFee, ext } = was.v1.tx.ext.sorobanData
    const other = new Map(instead.map(([from, to]) => [from.toXDR('base64'), to]))
    const swapped = (keys: xdr.LedgerKey[]) => keys.map(key => other.get(key.toXDR('base64')) ?? key)
    const { readOnly, readWrite } = resources.footprint
    const footprint = new xdr.LedgerFootprint({ readOnly: swapped(readOnly), readWrite: swapped(readWrite) })
    const data = new xdr.SorobanTransactionData({ ext, resourceFee, resources: new xdr.SorobanResources({ ...resources, footprint }) })
    return this.#builder(await this.#account(source))
      .addOperation(operation ?? was.v1.tx.operations[0]!)
      .setSorobanData(data)
      .build()
  }

  /** Ordinary Stellar operations, not signed yet. They run without a contract, so there is nothing to simulate. */
  async draft(source: string, operations: xdr.Operation[]) {
    const builder = this.#builder(await this.#account(source))
    for (const operation of operations) builder.addOperation(operation)
    return builder.build()
  }

  /**
   * Signs but does not send. The caller must save the hash first, so that a crash
   * can never leave a transaction nobody knows about.
   */
  sign(draft: Transaction, ...signers: Keypair[]): Signed {
    // Its minute starts here. A network that was slow to answer while we prepared it must not have used that up.
    const tx = restamp(draft, { until: Math.floor(Date.now() / 1_000) + GOOD_FOR_SECONDS })
    tx.sign(...signers)
    return signedAs(tx)
  }

  /** Sends the exact signed bytes. Safe to repeat: the network runs a transaction once. */
  async submit(signed: Signed): Promise<Outcome> {
    const tx = TransactionBuilder.fromXDR(signed.bytes, TESTNET.passphrase)
    for (let wait = 1; ; wait *= 2) {
      const sent = await retry(() => this.server.sendTransaction(tx)) // the same bytes, so repeating is safe
      if (sent.status === 'PENDING' || sent.status === 'DUPLICATE') break
      // Too late to send, but an earlier try may have got through before its answer was lost. So look it up.
      const why = sent.errorResult?.result.type
      if (why === 'txTooLate') break
      // This machine may lag behind and not know a new account yet, or an earlier try landed and used up the number.
      // Neither proves that the payment failed, so send the same bytes again and then look it up.
      const unsure = why === 'txNoAccount' || why === 'txBadSeq'
      if (sent.status === 'ERROR' && !unsure) throw new Refused(`the network rejected ${signed.hash}: ${why ?? 'no detail'}`)
      if (wait > 8) break
      await sleep(wait * 1000)
    }
    return this.settle(signed.hash, signed.validUntil, tx)
  }

  /** Waits for a definite answer. Losing contact throws, because silence is not proof of failure. */
  async settle(hash: string, validUntil: number, again?: Parameters<rpc.Server['sendTransaction']>[0]): Promise<Outcome> {
    for (let sent = Date.now(); ; ) {
      const found = await retry(() => this.server.getTransaction(hash))
      if (found.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) this.notBefore(found.ledger)
      if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return {
          status: 'success',
          hash,
          ledger: found.ledger,
          value: found.returnValue ? scValToNative(found.returnValue) : undefined,
          feePaid: BigInt(found.resultXdr.feeCharged.toString()),
          words: wordsOf(found),
        }
      }
      if (found.status === rpc.Api.GetTransactionStatus.FAILED)
        return { status: 'failed', hash, ledger: found.ledger, feePaid: BigInt(found.resultXdr.feeCharged.toString()) }
      // This server has seen ledgers past the deadline and not this hash, so it can no longer land.
      if (Number(found.latestLedgerCloseTime) > validUntil + 10) {
        // A server forgets old transactions. If its memory starts after ours could have landed, not knowing it proves nothing.
        if (Number(found.oldestLedgerCloseTime) >= validUntil - 60)
          throw new Error(`this server no longer remembers as far back as ${hash}`)
        return { status: 'expired', hash }
      }
      // The network can drop a transaction without a word, and so can the server that took it. The same bytes cannot run twice,
      // so we send them again, and to the other provider as well.
      if (again && Date.now() - sent > RESEND_MS) {
        this.#other?.sendTransaction(again).catch(() => {})
        await this.server.sendTransaction(again).catch(() => {})
        sent = Date.now()
      }
      await sleep(700)
    }
  }

  /**
   * Why a transaction failed, from the network's own record of running it. Null if no contract said why, or if it did not fail.
   * Undefined if this server no longer knows it. A server forgets after about a week, and this reason is kept nowhere else.
   */
  async failureCode(hash: string): Promise<number | null | undefined> {
    const no = await this.refusal(hash)
    return no ? no.code : no
  }

  /** The same, with the contract that said it and its words, to keep them longer than a server does. `readRefusal` reads those again. */
  async refusal(hash: string): Promise<(Said & { words: string }) | null | undefined> {
    const found = await this.#current(() => this.server.getTransaction(hash))
    if (found.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return undefined
    if (found.status !== rpc.Api.GetTransactionStatus.FAILED) return null
    const no = whoRefused(found.diagnosticEventsXdr ?? [])
    return no && { code: no.code, by: no.by, words: no.event.toXDR('base64') }
  }

  /** Every coin that moved in a transaction, and every answer inside it, as the network noted them down while it ran. */
  async tripOf(hash: string): Promise<Trip> {
    const found = await this.#current(() => this.server.getTransaction(hash))
    if (found.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new Error(`this server does not know ${hash}`)
    return tripIn(found.diagnosticEventsXdr ?? [])
  }

  /** What a contract answered, word for word. Undefined once this server has forgotten it. */
  async words(hash: string): Promise<string | undefined> {
    const found = await this.#current(() => this.server.getTransaction(hash))
    return found.status === rpc.Api.GetTransactionStatus.SUCCESS ? wordsOf(found) : undefined
  }

  /** Stellar ran this and undid all of it. A `Refused` is somebody's "no". Any other error is our own doing, or not known. */
  async whyUndone(hash: string): Promise<Error> {
    const found = await this.#current(() => this.server.getTransaction(hash))
    if (found.status !== rpc.Api.GetTransactionStatus.FAILED) return new Error(`Stellar undid ${hash}, and we could not find out why`)
    const events = found.diagnosticEventsXdr ?? []
    const no = whoRefused(events)
    if (no) return new Refused(`the contract refused with code ${no.code}`, no.code, no.by, tripIn(events))
    const name = operationNames(found.resultXdr).find(n => !/Success$/.test(n))
    if (!name) return new Error(`Stellar undid ${hash}, and we could not find out why`)
    const why = `Stellar undid ${hash}: ${IN_WORDS[name] ?? name}`
    return OUR_DOING.test(name) ? new Error(why) : new Refused(why)
  }

  /** The fingerprint of the code a contract runs now. Null if it is not there, or is a built-in token. */
  async code(contract: string): Promise<string | null> {
    return (await this.contract(contract))?.code ?? null
  }

  /** Is this contract code on the network? */
  async hasCode(hash: string): Promise<boolean> {
    const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') }))
    return (await this.#current(() => this.server.getLedgerEntries(key))).entries.length > 0
  }

  /** The code a contract runs, and what it keeps in its own storage. */
  async contract(contract: string): Promise<{ code: string; stored: Record<string, unknown> } | null> {
    const { entries } = await this.#current(() => this.server.getLedgerEntries(new Contract(contract).getFootprint()))
    const data = entries[0]?.val
    const instance =
      data?.type === 'contractData' && data.contractData.val.type === 'scvContractInstance' ? data.contractData.val.instance : null
    const runs = instance?.executable
    if (!runs || runs.type === 'contractExecutableStellarAsset') return null
    // Contracts can share one code through an entry that its owner can change (CAP-85). What counts is what runs right now.
    const shared =
      runs.type === 'contractExecutableExternalRef' && (await retry(() => this.server.getExternalRefWasmHash(runs.externalRef)))
    return {
      code: shared ? Buffer.from(shared).toString('hex') : runs.toXDR('hex').slice(-64),
      stored: Object.fromEntries((instance.storage ?? []).map(e => [[scValToNative(e.key)].flat().join(' '), scValToNative(e.val)])),
    }
  }

  /** What Stellar itself said about each ordinary operation in a failed transaction, such as "pathPaymentStrictSendUnderDestmin". */
  async failureNames(hash: string): Promise<string[]> {
    const found = await this.#current(() => this.server.getTransaction(hash))
    return found.status === rpc.Api.GetTransactionStatus.FAILED ? operationNames(found.resultXdr) : []
  }

  /** For setup scripts, where there is no run to record. */
  async send(signer: Keypair, operation: xdr.Operation): Promise<Settled> {
    return this.#inTurn(signer.publicKey(), () =>
      this.#finish(async () => this.sign(await this.simulate(signer.publicKey(), operation), signer)),
    )
  }

  /** Ordinary Stellar operations, which need no simulation. */
  async sendClassic(signers: [Keypair, ...Keypair[]], operations: xdr.Operation[]): Promise<Settled> {
    const source = signers[0].publicKey()
    return this.#inTurn(source, () => this.#finish(async () => this.sign(await this.draft(source, operations), ...signers)))
  }

  /** When a transaction closed, by Stellar's own clock. */
  async closedAt(hash: string): Promise<Date> {
    const found = await this.#current(() => this.server.getTransaction(hash))
    if (found.status !== 'SUCCESS') throw new Error(`${hash} is not there yet`)
    return new Date(Number(found.createdAt) * 1_000)
  }

  /** Pays to keep contracts and their code stored, so that a visitor never has to. */
  async payRent(payer: Keypair, contracts: string[], codeHashes: string[], minimum: number, target: number) {
    const keys = [
      ...contracts.map(c => new Contract(c).getFootprint()),
      ...codeHashes.map(h => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(h, 'hex') }))),
    ]
    const now = await this.ledger()
    const { entries } = await this.#current(() => this.server.getLedgerEntries(...keys))
    if (entries.length !== keys.length) throw new Error('some contracts are no longer stored on the network')
    const low = entries.filter(e => (e.liveUntilLedgerSeq ?? 0) - now < minimum).map(e => e.key)
    if (!low.length) return 0
    await this.#inTurn(payer.publicKey(), () =>
      this.#finish(async () => {
        const tx = new TransactionBuilder(await this.#account(payer.publicKey()), { fee: TOP_BID, networkPassphrase: TESTNET.passphrase })
          .setTimeout(GOOD_FOR_SECONDS)
          .addOperation(Operation.extendFootprintTtl({ extendTo: target }))
          .setSorobanData(new SorobanDataBuilder().setReadOnly(low).build())
          .build()
        const answer = await this.#tryOut(tx)
        return this.sign(rpc.assembleTransaction(tx, answer).build(), payer)
      }),
    )
    return low.length
  }

  async #inTurn<T>(account: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.#turns.get(account) ?? Promise.resolve()).then(work, work)
    this.#turns.set(account, mine)
    return mine
  }

  /** Makes a new transaction only when the last one is proven dead, so nothing can happen twice. */
  async #finish(make: () => Promise<Signed>): Promise<Settled> {
    for (let tries = 1; ; tries++) {
      const outcome = await this.submit(await make())
      if (outcome.status === 'success') return outcome
      if (outcome.status === 'failed') throw await this.whyUndone(outcome.hash)
      if (tries === 3) throw new Error(`${outcome.hash} was never picked up`)
    }
  }

  async balance(token: string, owner: string): Promise<bigint> {
    return (await this.read(token, 'balance', address(owner))) as bigint
  }

  #builder(account: Account) {
    return new TransactionBuilder(account, { fee: TOP_BID, networkPassphrase: TESTNET.passphrase }).setTimeout(GOOD_FOR_SECONDS)
  }
}

/**
 * What a contract answered in a transaction, held against Stellar's permanent record. `words` can come from anyone, because they
 * only count if the ledger has their fingerprint. Without them a server has to remember, and after about a week none does.
 */
export async function answerOf(hash: string, words?: string): Promise<{ answer: unknown } | 'missing' | 'mismatch' | 'forgotten'> {
  const record = await publicRecord<{ result_xdr: string }>(`/transactions/${hash}`)
  if (!record) return 'missing'
  const said = words ?? (await (await connect()).words(hash))
  return said === undefined ? 'forgotten' : (answerIn(said, record.result_xdr) ?? 'mismatch')
}

/**
 * The same transaction with another deadline, and with another number or a higher bid if asked. It has no signature, because none
 * would fit any more. With `from`, it also counts when the account has skipped some numbers since then.
 */
export function restamp(draft: Transaction, to: { until: number; number?: bigint; from?: bigint; extraBid?: number }): Transaction {
  const envelope = draft.toEnvelope()
  if (envelope.type !== 'envelopeTypeTx') throw new Error('only a plain transaction can be signed here')
  const { sourceAccount, fee, seqNum, memo, operations, ext } = envelope.v1.tx
  const timeBounds = new xdr.TimeBounds({ minTime: 0n, maxTime: BigInt(to.until) })
  const cond =
    to.from === undefined
      ? xdr.Preconditions.precondTime(timeBounds)
      : xdr.Preconditions.precondV2(
          new xdr.PreconditionsV2({
            timeBounds,
            ledgerBounds: null,
            minSeqNum: to.from,
            minSeqAge: 0n,
            minSeqLedgerGap: 0,
            extraSigners: [],
          }),
        )
  const tx = new xdr.Transaction({
    sourceAccount,
    fee: fee + (to.extraBid ?? 0),
    seqNum: to.number ?? seqNum,
    cond,
    memo,
    operations,
    ext,
  })
  return new Transaction(xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx, signatures: [] })), TESTNET.passphrase)
}

export const hashOf = (tx: Transaction) => Buffer.from(tx.hash()).toString('hex')
export const signedAs = (tx: Transaction): Signed => ({
  hash: hashOf(tx),
  validUntil: Number(tx.timeBounds!.maxTime),
  bytes: tx.toXDR(),
})

export const call = (contract: string, method: string, ...args: xdr.ScVal[]) => new Contract(contract).call(method, ...args)
export const address = (a: string) => new Address(a).toScVal()
export const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' })
export const u128 = (n: bigint) => nativeToScVal(n, { type: 'u128' })
export const u64 = (n: bigint) => nativeToScVal(n, { type: 'u64' })
export const u32 = (n: number) => xdr.ScVal.scvU32(n)
export const symbol = (s: string) => xdr.ScVal.scvSymbol(s)
export const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'))
export const list = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items)
/** Soroban structs are maps with their field names in alphabetical order. */
export const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.entries(fields)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, val]) => new xdr.ScMapEntry({ key: symbol(key), val })),
  )

export type Intent = {
  owner: string
  recipient: string
  route: string
  revision: number
  venue: string
  token_in: string
  token_out: string
  amount_in: bigint
  min_out: bigint
  nonce: bigint
  expires_ledger: number
}
export const intent = (i: Intent) =>
  struct({
    owner: address(i.owner),
    recipient: address(i.recipient),
    route: symbol(i.route),
    revision: u32(i.revision),
    venue: address(i.venue),
    token_in: address(i.token_in),
    token_out: address(i.token_out),
    amount_in: i128(i.amount_in),
    min_out: i128(i.min_out),
    nonce: u64(i.nonce),
    expires_ledger: u32(i.expires_ledger),
  })

/** The result of each ordinary operation, as Stellar names it. Read from the network's own record. */
export function operationNames(result: xdr.TransactionResult): string[] {
  const inner = result.result as { type: string; results?: xdr.OperationResult[] }
  return (inner.results ?? []).map(r => {
    if (r.type !== 'opInner') return r.type
    const { type, ...arm } = r.tr as unknown as { type: string } & Record<string, { type?: string }>
    return Object.values(arm).find(v => v?.type)?.type ?? type
  })
}

/**
 * Other people use the same contracts between our estimate and our turn, which can make the same call cost slightly more.
 * Without room for that, a good transaction fails.
 */
function withRoom(estimate: SorobanDataBuilder) {
  const { resources, resourceFee } = estimate.build()
  const more = (n: number) => Math.ceil(n * 1.15)
  return new SorobanDataBuilder(estimate.build())
    .setResources(more(resources.instructions), more(resources.diskReadBytes), more(resources.writeBytes))
    .setResourceFee((resourceFee * 125n) / 100n)
}

/** The dollar can wait for a bad connection, so a lap outlasts one this long. At the start, a person is waiting. */
const LONGEST_SILENCE_MS = 180_000
const AT_THE_START_MS = 20_000

/** What a server calls a fault of its own, in the language it speaks with us (JSON-RPC). */
const INTERNAL_ERROR = -32_603

/** We heard nothing we can use: no reply in time, no connection, a blank answer, "too busy", or "I am broken". */
const heardNothing = (error: unknown) => {
  if (error instanceof TypeError) return true
  const { isAxiosError, response, code } = (error ?? {}) as { isAxiosError?: boolean; response?: { status: number }; code?: unknown }
  if (code === INTERNAL_ERROR) return true
  return response ? response.status === 429 || response.status >= 500 : isAxiosError === true
}

/**
 * Tries again after a dropped connection. A refusal is an answer, so it is never retried.
 * Only for questions, and for sending the same signed bytes: asking those twice changes nothing.
 */
async function retry<T>(work: () => Promise<T>, longest = LONGEST_SILENCE_MS): Promise<T> {
  const began = Date.now()
  for (let tries = 1; ; tries++) {
    try {
      const answer = await work()
      if (answer === undefined) throw new TypeError('a blank answer')
      return answer
    } catch (error) {
      if (error instanceof Refused || error instanceof NoAnswer) throw error
      const silent = heardNothing(error)
      if (silent && Date.now() - began > longest)
        throw new NoAnswer(`Stellar's test server gave no usable answer for ${longest / 1_000} seconds`)
      if (!silent && tries >= 4) throw error
      await sleep(silent ? Math.min(2_000, 250 * 2 ** tries) : 400 * 2 ** tries)
    }
  }
}

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

/** What Stellar calls a failure, in words. */
const IN_WORDS: Record<string, string> = {
  pathPaymentStrictSendUnderDestmin: 'less would have arrived than we accept',
  pathPaymentStrictReceiveOverSendmax: 'it would have cost more than we accept',
  pathPaymentStrictSendTooFewOffers: 'there were not enough offers',
  pathPaymentStrictReceiveTooFewOffers: 'there were not enough offers',
  invokeHostFunctionTrapped: 'a contract broke down',
  invokeHostFunctionResourceLimitExceeded: 'our estimate of the work was too small',
  invokeHostFunctionInsufficientRefundableFee: 'our estimate of the fee was too small',
  invokeHostFunctionEntryArchived: 'some of the data it needs has been archived',
}
/** These say that we asked badly or could not pay, and nothing about whoever we asked. */
const OUR_DOING = /Malformed|Underfunded|SrcNoTrust|LowReserve|ResourceLimitExceeded|InsufficientRefundableFee|EntryArchived/

/**
 * Reads what the network noted down while it ran a call. Every coin on Stellar reports a payment in the same words. The amount
 * stands alone, or beside a note about who it is for.
 */
export function tripIn(events: xdr.DiagnosticEvent[]): Trip {
  const trip: Trip = { moves: [], answers: [] }
  for (const { event } of events) {
    if (!event.contractId) continue
    const by = Address.contract(event.contractId.toBytes()).toString()
    const [what, first, second] = event.body.v0.topics.map(t => scValToNative(t) as unknown)
    const said = () => scValToNative(event.body.v0.data) as unknown
    if (event.type.name === 'diagnostic' && what === 'fn_return') trip.answers.push({ by, method: String(first), value: said() })
    if (event.type.name === 'contract' && what === 'transfer') {
      const paid = said() as bigint | { amount: bigint }
      trip.moves.push({ coin: by, from: String(first), to: String(second), amount: typeof paid === 'bigint' ? paid : paid.amount })
    }
  }
  return trip
}

type Said = { code: number; by: string | undefined }
/** Who said no, and its number, from words that `Chain.refusal` gave. Null if they say no such thing. */
export function readRefusal(words: string): Said | null {
  const no = whoRefused([xdr.DiagnosticEvent.fromXDR(words, 'base64')])
  return no && { code: no.code, by: no.by }
}

/** The first contract that said no. When an account is asked for approval, its reason is only in the events. */
function whoRefused(events: xdr.DiagnosticEvent[]): (Said & { event: xdr.DiagnosticEvent }) | null {
  const within = (value: xdr.ScVal): number | null => {
    if (value.type === 'scvError' && value.error.type === 'sceContract') return value.error.contractCode
    if (value.type === 'scvVec')
      for (const item of value.vec ?? []) {
        const code = within(item)
        if (code !== null) return code
      }
    return null
  }
  for (const event of events) {
    const { contractId, body } = event.event
    for (const value of [...body.v0.topics, body.v0.data]) {
      const code = within(value)
      if (code !== null) return { code, by: contractId ? Address.contract(contractId.toBytes()).toString() : undefined, event }
    }
  }
  return null
}

function refusal(text: string, events: xdr.DiagnosticEvent[] = []) {
  const no = whoRefused(events)
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(text)?.[1] ?? no?.code)
  return code
    ? new Refused(`the contract refused with code ${code}`, code, no?.code === code ? no.by : undefined, tripIn(events))
    : new Refused(text.slice(0, 400))
}
