import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { UltraHonkBackend } from '@aztec/bb.js'
import type { xdr } from '@stellar/stellar-sdk'
import {
  ChainClient,
  CircuitProver,
  type DisclosureBundle,
  type DisclosureRequest,
  DisclosureVerifyError,
  type InvokeResult,
  type KeyPair,
  MemoryStore,
  type Point,
  type RecipientKeys,
  type Signer,
  StateEngine,
  StateUnverifiedError,
  type TransferEvent,
  addressToField,
  auditTransfer,
  auditorPublicKey,
  buildRegisterWitness,
  buildTransferWitness,
  buildWithdrawWitness,
  bytesToHex,
  commit,
  fetchEvents,
  generateKeys,
  generateRecipientKeys,
  newDisclosureRequest,
  hexToBytes,
  pointFromBytes,
  pointToBytes,
  proveRecipientDisclosure,
  randomScalar,
  setUltraHonkBackendLoader,
  submitDeposit,
  submitMerge,
  submitRegister,
  submitTransfer,
  submitWithdraw,
  verifyDisclosure,
} from 'stellar-confidential-token-sdk'
import { type CircuitName, loadCircuit } from 'stellar-confidential-token-sdk/proving/artifacts'

// The preview library for private transfers needs an older Stellar toolkit than the rest of Halley, so it lives here alone.
// It never sends anything: it hands back a call as plain text, and Halley sends that the way it sends everything else.

// That toolkit reaches the network in a way of its own. Through `fetch`, it is as patient with a bad connection as we are.
const toolkit = createRequire(createRequire(import.meta.url).resolve('@stellar/stellar-sdk'))
toolkit('axios').defaults.adapter = 'fetch'

/** A contract call. The arguments are XDR in base64. */
export type Call = { method: string; args: string[] }
export type { DisclosureBundle, DisclosureRequest }

/** Each thread takes memory. A server with half a gigabyte has room for one: it proves the same, only slower. */
const SMALL_SERVER = 600 * 2 ** 20
const allowed = process.constrainedMemory()
const THREADS = allowed > 0 && allowed < SMALL_SERVER ? 1 : Math.min(4, availableParallelism())

/**
 * Proofs use a public list of numbers that Aztec publishes. It is fetched once from crs.aztec.network and kept here.
 * Never more than a few threads, so that proving leaves room for the laps.
 */
const NUMBERS = '.data/proving'
/** Whoever could swap this file could fool a reader with a false proof, so it is fixed. It is 128 bytes and never changes. */
const NUMBERS_ARE = '01797bfc4de5a96f0e516a9ea4537d18786dc30cb991aca4274c95822b69c32f'
setUltraHonkBackendLoader(async () => {
  mkdirSync(NUMBERS, { recursive: true })
  return class extends UltraHonkBackend {
    constructor(bytecode: string) {
      super(bytecode, { threads: THREADS, crsPath: NUMBERS })
    }
  }
})
const inLibrary = (path: string) => fileURLToPath(import.meta.resolve(`stellar-confidential-token-sdk/circuits/${path}`))

/** Proving takes a lot of memory, so only one proof is made at a time, and the memory is given back. */
let line: Promise<unknown> = Promise.resolve()
function withProver<T>(make: () => CircuitProver, work: (prover: CircuitProver) => Promise<T>): Promise<T> {
  const mine = line.then(async () => {
    const prover = make()
    try {
      const answer = await work(prover)
      if (sha256(readFileSync(`${NUMBERS}/bn254_g2.dat`)) !== NUMBERS_ARE)
        throw new Error(`${NUMBERS} holds different numbers from the ones Aztec published. Delete that folder and try again`)
      return answer
    } finally {
      await prover.destroy()
    }
  })
  line = mine.catch(() => {})
  return mine
}
const proofOf = (circuit: CircuitName, inputs: Record<string, string>) =>
  withProver(
    () => new CircuitProver(loadCircuit(circuit)),
    async p => (await p.prove(inputs)).proof,
  )
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** The keys the checking contract must hold, or it would be checking something other than what this library proves. */
export const CHECKING_KEYS = (['Register', 'Withdraw', 'Transfer'] as const).map((name, number) => ({
  name,
  number,
  sha256: sha256(readFileSync(inLibrary(`vks/${name.toLowerCase()}.vk.bin`))),
}))
export { sha256 }
const point = (hex: string): Point => pointFromBytes(hexToBytes(hex))

/** Providers drop connections, and some of their machines lag behind. Ask again until the answer is new enough. */
export async function patiently<T>(ask: () => Promise<T>, goodEnough: (answer: T) => boolean, waitMs = 1_000): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      const answer = await ask()
      if (goodEnough(answer)) return answer
      if (tries === 60) throw new Error('the provider is stuck behind')
    } catch (error) {
      if (tries >= 60 || (tries >= 5 && !(error instanceof StateUnverifiedError))) throw error
    }
    await new Promise(done => setTimeout(done, waitMs))
  }
}

/** Someone the token names in advance, who can read every amount in it. */
export function newAuditor() {
  const secret = randomScalar()
  return { secret, publicKey: bytesToHex(pointToBytes(auditorPublicKey(secret))) }
}
/** Someone a holder may choose to show one amount to. The request works once: it carries a random number. */
export class Reader {
  #keys: RecipientKeys = generateRecipientKeys()
  request: DisclosureRequest
  /** `overheard` is for a test: someone who saw another reader's request and answers to it with their own key. */
  constructor(overheard?: DisclosureRequest) {
    this.request = { ...newDisclosureRequest(this.#keys), ...(overheard ? { nu: overheard.nu } : {}) }
  }
  /** The same reader with a new question. An old answer must not fit it. */
  asksAgain() {
    const next = new Reader()
    next.#keys = this.#keys
    next.request = newDisclosureRequest(this.#keys)
    return next
  }
  /** The amount, or the reason it was turned down. Everything but the proof is looked up on Stellar again. */
  async read(token: PrivateToken, shown: DisclosureBundle): Promise<{ amount: bigint } | { refused: string }> {
    const pinned = JSON.parse(readFileSync(inLibrary('disclosure/disclose_recipient.vk.json'), 'utf8')) as { vkBase64: string }
    try {
      const { amount } = await withProver(disclosing, prover =>
        verifyDisclosure({
          client: token.client,
          bundle: shown,
          request: this.request,
          keys: this.#keys,
          prover,
          pinnedVk: Buffer.from(pinned.vkBase64, 'base64'),
        }),
      )
      return { amount }
    } catch (error) {
      if (error instanceof DisclosureVerifyError) return { refused: error.stage }
      throw error
    }
  }
}
const disclosing = () => new CircuitProver(JSON.parse(readFileSync(inLibrary('disclosure/disclose_recipient.json'), 'utf8')), { zk: true })

/** One private token on the test network. */
export class PrivateToken {
  readonly id: string
  readonly client: ChainClient
  readonly from: number
  /** The newest ledger we know something happened in. An answer from before it would be wrong. */
  readonly seen: () => number
  constructor(o: { id: string; rpc: string; passphrase: string /** The ledger it was made in. */; since: number; seen: () => number }) {
    this.id = o.id
    this.seen = o.seen
    this.from = o.since
    this.client = new ChainClient({ rpcUrl: o.rpc, networkPassphrase: o.passphrase, contracts: { token: o.id, verifier: '', auditor: '' } })
  }
  /** What anyone can see of one transfer. */
  async transfer(hash: string): Promise<TransferEvent> {
    const { events } = await patiently(
      () => fetchEvents(this.client, { startLedger: this.from }),
      got => got.latestLedger >= this.seen(),
    )
    const found = events.find(e => e.txHash === hash && e.type === 'transfer')
    if (!found) throw new Error(`no private transfer in ${hash}`)
    return found as TransferEvent
  }
  audit(secret: bigint, seen: TransferEvent) {
    const { amount, channelsAgree } = auditTransfer(secret, seen)
    return channelsAgree ? amount : null
  }
}

/** A holder. Its keys and balance exist only in memory, and are gone when the trip ends. */
export class PrivateWallet {
  readonly address: string
  readonly #token: PrivateToken
  readonly #keys: KeyPair
  readonly #book: StateEngine
  constructor(token: PrivateToken, address: string) {
    this.address = address
    this.#token = token
    this.#keys = generateKeys(addressToField(token.id))
    this.#book = new StateEngine({ client: token.client, store: new MemoryStore(), keys: this.#keys, address, fromLedger: token.from })
  }
  async open(auditorId: number): Promise<Call> {
    const w = buildRegisterWitness(this.#keys, this.address)
    return this.#call(async (c, s) => submitRegister(c, s, this.address, auditorId, w, await proofOf('register', w.inputs)))
  }
  putIn = (atoms: bigint) => this.#call((c, s) => submitDeposit(c, s, this.address, this.address, atoms))
  /** Money that arrived has to be added up before it can be spent. */
  collect = () => this.#call((c, s) => submitMerge(c, s, this.address))

  /** Worked out from the public record with our own key, then checked against what the contract holds. It throws if they differ. */
  async balance() {
    const { spendable, receiving } = await this.#sync()
    return { ready: spendable.v, arrived: receiving.v }
  }

  /** `invent` is for a test: it claims to own that much more than is true, and makes a real proof of the lie. */
  async pay(to: string, atoms: bigint, auditorKey: string, invent = 0n): Promise<{ call: Call; changed: Call }> {
    const [{ v, r }, { account: other }] = await Promise.all([
      this.#mine(),
      patiently(
        () => this.#token.client.confidentialBalanceAt(to),
        got => got.latestLedger >= this.#token.seen(),
      ),
    ])
    if (!other) throw new Error(`${to} has not opened a private balance`)
    const auditor = point(auditorKey)
    const w = buildTransferWitness({
      keys: this.#keys,
      v: v + invent,
      r,
      amount: atoms,
      pvkB: other.viewingPublicKey,
      kAudR: auditor,
      kAudS: auditor,
    })
    const proof = await proofOf('transfer', w.inputs)
    const lie = { ...w, payload: { ...w.payload, cTransfer: commit(atoms + 1n, w.recipientView.rTransfer) } }
    const as = (said: typeof w) => this.#call((c, s) => submitTransfer(c, s, this.address, to, said, proof))
    return { call: await as(w), changed: await as(lie) }
  }
  async takeOut(atoms: bigint, auditorKey: string): Promise<Call> {
    const { v, r } = await this.#mine()
    const w = buildWithdrawWitness({ keys: this.#keys, v, r, amount: atoms, kAudS: point(auditorKey) })
    return this.#call(async (c, s) => submitWithdraw(c, s, this.address, this.address, atoms, w, await proofOf('withdraw', w.inputs)))
  }
  /** Shows one reader the amount of one transfer this wallet received, and nothing else. */
  async show(hash: string, request: DisclosureRequest): Promise<DisclosureBundle> {
    const event = await this.#token.transfer(hash)
    return withProver(disclosing, prover => proveRecipientDisclosure({ keys: this.#keys, event, request, prover }))
  }
  /** For a test: what this wallet's key makes of a transfer that was not meant for it. Nonsense, if the token works. */
  guess = (seen: TransferEvent) => this.#book.decryptIncoming(seen.rE, seen.vTilde, seen.sigma).vTransfer
  /** Everything that must never leave this wallet. Used only to search our own reports for it. */
  secrets = () => [this.#keys.sk, this.#keys.vk]

  #sync = () =>
    patiently(
      () => this.#book.sync(),
      state => state.syncedLedger >= this.#token.seen(),
    )
  async #mine() {
    await this.#sync()
    return patiently(
      () => this.#book.spendableForProof(),
      () => true,
    )
  }
  async #call(submit: (client: ChainClient, signer: Signer) => Promise<InvokeResult>): Promise<Call> {
    let call: Call | null = null
    const recorder = {
      cfg: this.#token.client.cfg,
      invoke: async (_: string, method: string, args: xdr.ScVal[]) => {
        call = { method, args: args.map(a => a.toXDR('base64')) }
        return { hash: '', status: 'not sent' }
      },
    } as unknown as ChainClient
    await submit(recorder, { publicKey: this.address, sign: () => Promise.reject(new Error('this library may not sign')) })
    return call!
  }
}
