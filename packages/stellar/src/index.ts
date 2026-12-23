import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'

/** Everything here is bound to the test network. There is no setting that changes it. */
export const TESTNET = {
  name: 'testnet',
  passphrase: Networks.TESTNET,
  rpc: 'https://soroban-testnet.stellar.org',
  horizon: 'https://horizon-testnet.stellar.org',
  friendbot: 'https://friendbot.stellar.org',
} as const

export class Refused extends Error {
  readonly code: number | undefined
  constructor(message: string, code?: number) {
    super(message)
    this.code = code
  }
}

export type Signed = { hash: string; validUntil: number; bytes: string }
export type Settled = { hash: string; ledger: number; value: unknown; feePaid: bigint }
export type Outcome = ({ status: 'success' } & Settled) | { status: 'failed'; hash: string; ledger: number } | { status: 'expired'; hash: string }

export async function connect() {
  const server = new rpc.Server(TESTNET.rpc)
  const found = (await server.getNetwork()).passphrase
  if (found !== TESTNET.passphrase) throw new Error(`refusing to run: connected to "${found}", not the test network`)
  return new Chain(server)
}

export class Chain {
  readonly server: rpc.Server
  constructor(server: rpc.Server) {
    this.server = server
  }

  async ledger() {
    return (await this.server.getLatestLedger()).sequence
  }

  /** Test XLM from Stellar's own faucet. */
  async fund(address: string) {
    const answer = await fetch(`${TESTNET.friendbot}?addr=${encodeURIComponent(address)}`)
    if (!answer.ok && !(await answer.text()).includes('op_already_exists')) throw new Error(`faucet refused: ${answer.status}`)
  }

  /** Asks the network what a call would do. Sends nothing. */
  async read(contract: string, method: string, ...args: xdr.ScVal[]): Promise<unknown> {
    const nobody = new Account(StrKey.encodeEd25519PublicKey(Buffer.alloc(32)), '0')
    const tx = this.#builder(nobody).addOperation(new Contract(contract).call(method, ...args)).build()
    const answer = await this.server.simulateTransaction(tx)
    if (rpc.Api.isSimulationError(answer)) throw refusal(answer.error)
    return answer.result ? scValToNative(answer.result.retval) : undefined
  }

  /** Works out the exact cost and permissions of a call. Signs and sends nothing. */
  async simulate(source: string, operation: xdr.Operation) {
    const draft = this.#builder(await this.server.getAccount(source)).addOperation(operation).build()
    const answer = await this.server.simulateTransaction(draft)
    if (rpc.Api.isSimulationError(answer)) throw refusal(answer.error)
    if (rpc.Api.isSimulationRestore(answer)) throw new Refused('some contract data is archived and must be restored first')
    return rpc.assembleTransaction(draft, answer).build()
  }

  /**
   * Signs but does not send. The caller must save the hash first, so that a crash
   * can never leave a transaction nobody knows about.
   */
  sign(tx: Transaction, ...signers: Keypair[]): Signed {
    tx.sign(...signers)
    return { hash: Buffer.from(tx.hash()).toString('hex'), validUntil: Number(tx.timeBounds!.maxTime), bytes: tx.toXDR() }
  }

  /** Sends the exact signed bytes. Safe to repeat: the network runs a transaction once. */
  async submit(signed: Signed): Promise<Outcome> {
    const tx = TransactionBuilder.fromXDR(signed.bytes, TESTNET.passphrase)
    for (let wait = 1; ; wait *= 2) {
      const sent = await this.server.sendTransaction(tx)
      if (sent.status === 'PENDING' || sent.status === 'DUPLICATE') break
      if (sent.status === 'ERROR') throw new Refused(`the network rejected ${signed.hash}: ${sent.errorResult?.toXDR('base64') ?? 'no detail'}`)
      if (wait > 8) break
      await sleep(wait * 1000)
    }
    return this.settle(signed.hash, signed.validUntil)
  }

  /** Waits for a definite answer. Losing contact throws, because silence is not proof of failure. */
  async settle(hash: string, validUntil: number): Promise<Outcome> {
    for (;;) {
      const found = await this.server.getTransaction(hash)
      if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return {
          status: 'success',
          hash,
          ledger: found.ledger,
          value: found.returnValue ? scValToNative(found.returnValue) : undefined,
          feePaid: BigInt(found.resultXdr.feeCharged.toString()),
        }
      }
      if (found.status === rpc.Api.GetTransactionStatus.FAILED) return { status: 'failed', hash, ledger: found.ledger }
      // This server has seen ledgers past the deadline and not this hash, so it can no longer land.
      if (Number(found.latestLedgerCloseTime) > validUntil + 10) return { status: 'expired', hash }
      await sleep(1500)
    }
  }

  /** For setup scripts, where there is no run to record. */
  async send(signer: Keypair, operation: xdr.Operation): Promise<Settled> {
    return this.#finish(this.sign(await this.simulate(signer.publicKey(), operation), signer))
  }

  /** Ordinary Stellar operations, which need no simulation. */
  async sendClassic(signers: [Keypair, ...Keypair[]], operations: xdr.Operation[]): Promise<Settled> {
    const builder = this.#builder(await this.server.getAccount(signers[0].publicKey()))
    for (const operation of operations) builder.addOperation(operation)
    return this.#finish(this.sign(builder.build(), ...signers))
  }

  async #finish(signed: Signed): Promise<Settled> {
    const outcome = await this.submit(signed)
    if (outcome.status !== 'success') throw new Error(`${outcome.hash} ended as ${outcome.status}`)
    return outcome
  }

  async balance(token: string, owner: string): Promise<bigint> {
    return (await this.read(token, 'balance', address(owner))) as bigint
  }

  #builder(account: Account) {
    return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase }).setTimeout(60)
  }
}

export const call = (contract: string, method: string, ...args: xdr.ScVal[]) => new Contract(contract).call(method, ...args)
export const address = (a: string) => new Address(a).toScVal()
export const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' })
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

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

function refusal(text: string) {
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1]
  return new Refused(code ? `the contract refused with code ${code}` : text.slice(0, 400), code ? Number(code) : undefined)
}
