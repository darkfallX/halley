import { createHash, randomBytes } from 'node:crypto'
import { formatUnits } from '@orbit/domain'
import { type Manifest, REASONS_GUARD, codeIn, tooLate, unlessTooLate, untilInTime } from '@orbit/routes'
import type { Arm, Check, Moment, Proof } from '@orbit/sdk'
import {
  type Chain,
  Refused,
  type Settled,
  type Signed,
  address,
  bytes,
  call,
  i128,
  intent,
  list,
  struct,
  symbol,
  u32,
  u64,
} from '@orbit/stellar'
import { Address, Asset, Keypair, Operation, type xdr } from '@stellar/stellar-sdk'

export const UNIT = 10_000_000n
export const units = (atoms: bigint) => formatUnits(atoms, 7).replace(/\.?0+$/, '')
export type Kind =
  'lab-pool' | 'lab-feed' | 'lab-vault' | 'lab-bridge' | 'lab-shop' | 'orbit-registry' | 'orbit-consumer' | 'soroswap-venue'
export type Order = { owner: string; route: string; venue: string; amount: bigint; back?: boolean; atLeast?: bigint }

/** The code that Soroswap runs on the real network, by its fingerprint. From github.com/soroswap/core, public/mainnet.contracts.json. */
export const SOROSWAP_CODE = {
  pair: '18051456816b66f12e773a56f77c5794fac1b1fb7ab6e22d4fad5a412770f73e',
  factory: '5db738b05d9148128a240b0e2c1cb935c2805192bf98a579421aacda364c8dae',
  router: '4c3db3ebd2d6a2ab23de1f622eaabb39501539b4611b68622ec4e47f76c4ba07',
} as const
/** A Soroswap of our own: its three contracts, and our adapter that lets the guard trade there. */
export type Soroswap = { factory: string; router: string; pair: string; venue: string }

export type BenchOptions = {
  /** What the lab account starts with, of each coin. */ float?: bigint
  chain: Chain
  /** Used only to publish rules, because the public lap uses the same account. Give it the lap's own connection, so the two take turns. */
  adminChain?: Chain
  manifest: Manifest
  /** `admin` publishes the rules. `issuer` makes test coins, which are worth nothing. */
  keys: { admin: Keypair; issuer: Keypair }
  seed?: string
  onMoment?: (m: Moment) => void
}

/**
 * Everything one experiment may use. It makes its own contracts with its own throwaway account, and it can only break those:
 * the network, the contracts themselves, and `break` below each refuse anything else.
 */
export class Bench {
  readonly chain: Chain
  readonly manifest: Manifest
  readonly seed: string
  readonly made: Record<string, string> = {}
  readonly timeline: Moment[] = []
  readonly checks: Check[] = []
  readonly outcome: Partial<Record<Arm, string>> = {}
  readonly #o: BenchOptions
  #hand: Promise<Keypair> | null = null
  #over = false
  /** The code of each thing we made, for the rules. */
  readonly #code: Record<string, string> = {}
  readonly #soroswaps: Soroswap[] = []
  #prices: { feed: string; price: bigint; ageSeconds: number; setAt: number }[] = []

  constructor(o: BenchOptions) {
    this.#o = o
    this.chain = o.chain
    this.manifest = o.manifest
    this.seed = o.seed ?? randomBytes(8).toString('hex')
    if (!/^[0-9a-f]{16}$/.test(this.seed)) throw new RangeError('a seed is 16 hexadecimal characters')
  }

  get usd() {
    return this.manifest.assets.ODUSD
  }
  get eur() {
    return this.manifest.assets.ODEUR
  }

  // What happened, and what we checked.

  /** Nothing more may happen after this. */
  end() {
    this.#over = true
  }
  say(who: Arm | 'lab', what: Moment['what'], text: string, hash?: string) {
    if (this.#over) throw new Error('this experiment is over')
    const moment: Moment = { at: new Date().toISOString(), who, what, text, ...(hash ? { hash } : {}) }
    this.timeline.push(moment)
    this.#o.onMoment?.(moment)
  }
  check(who: Arm | 'lab', what: string, expected: unknown, found: unknown, proof: Proof, hash?: string, words?: string) {
    const [a, b] = [String(expected), String(found)]
    this.checks.push({ who, what, expected: a, found: b, ok: a === b, proof, ...(hash && { hash }), ...(words && { words }) })
    return a === b
  }
  /** What a contract answered and wrote down on Stellar. Code 0 is a yes. A no comes with its words, so that it can always be shown. */
  answer(arm: Arm, what: string, code: number, done: Settled) {
    const said = this.inTime(code, codeIn(done.value))
    this.check(arm, what, code, said, code ? 'recorded refusal' : 'settled', done.hash, code ? done.words : undefined)
    return said
  }

  /**
   * Gives a contract's answer back, unless all it says is that we were too slow. That proves nothing about the contract, so the
   * experiment could not be finished. `wanted` is what it should say, for stories that make something late on purpose.
   */
  inTime(wanted: number, said: number): number {
    const why = said === wanted ? null : lateness(said)
    if (why) throw new Error(why)
    return said
  }

  // Things made for this experiment only.

  /** The account that owns this experiment's contracts. Nobody keeps its key. */
  hand() {
    return (this.#hand ??= this.account('the lab account', {
      usd: this.#o.float ?? 5_000_000n * UNIT,
      eur: this.#o.float ?? 5_000_000n * UNIT,
    }))
  }

  async account(name: string, holds: { usd?: bigint; eur?: bigint } = {}): Promise<Keypair> {
    const { issuer } = this.#o.keys
    const account = Keypair.random()
    await this.chain.fund(account.publicKey())
    const assets = [
      [new Asset('ODUSD', this.manifest.issuer), holds.usd ?? 0n],
      [new Asset('ODEUR', this.manifest.issuer), holds.eur ?? 0n],
    ] as const
    // The issuer signs only when it pays. Stellar turns away a signature that nothing needs.
    const signers: [Keypair, ...Keypair[]] = assets.some(([, atoms]) => atoms) ? [account, issuer] : [account]
    await this.chain.sendClassic(
      signers,
      assets.flatMap(([asset, atoms]) => [
        Operation.changeTrust({ asset }),
        ...(atoms
          ? [Operation.payment({ source: issuer.publicKey(), destination: account.publicKey(), asset, amount: units(atoms) })]
          : []),
      ]),
    )
    this.say('lab', 'setup', `Opened ${name}, holding ${units(holds.usd ?? 0n)} ODUSD and ${units(holds.eur ?? 0n)} ODEUR`)
    return account
  }

  create(kind: Kind, name: string, ...constructorArgs: xdr.ScVal[]): Promise<string> {
    return this.#from(this.manifest.code[kind]!, name, constructorArgs)
  }
  async #from(code: string, name: string, constructorArgs: xdr.ScVal[] = []): Promise<string> {
    if (this.made[name]) throw new Error(`there is already a "${name}"`)
    const hand = await this.hand()
    const salt = createHash('sha256').update(`${this.seed}/${name}`).digest()
    const done = await this.chain.send(
      hand,
      Operation.createCustomContract({
        address: Address.fromString(hand.publicKey()),
        wasmHash: Buffer.from(code, 'hex'),
        salt,
        constructorArgs,
      }),
    )
    this.made[name] = String(done.value)
    this.#code[this.made[name]] = code
    this.say('lab', 'setup', `Made ${name}`, done.hash)
    return this.made[name]
  }

  async pool(name: string, depth: bigint) {
    return this.poolOf(name, depth * UNIT, depth * UNIT)
  }
  async poolOf(name: string, usd: bigint, eur: bigint) {
    const id = await this.create('lab-pool', name, address((await this.hand()).publicKey()), address(this.usd), address(this.eur))
    const done = await this.chain.send(await this.hand(), call(id, 'deposit', i128(usd), i128(eur)))
    this.say('lab', 'setup', `Put ${units(usd)} ODUSD and ${units(eur)} ODEUR into ${name}`, done.hash)
    return id
  }

  /** Soroswap's own code, the same as on the real network, with a pool of our two test coins in it. */
  async soroswap(usd: bigint, eur: bigint): Promise<Soroswap> {
    const hand = await this.hand()
    const factory = await this.#from(SOROSWAP_CODE.factory, "Soroswap's factory")
    await this.chain.send(hand, call(factory, 'initialize', address(hand.publicKey()), bytes(SOROSWAP_CODE.pair)))
    const router = await this.#from(SOROSWAP_CODE.router, "Soroswap's router")
    await this.chain.send(hand, call(router, 'initialize', address(factory)))
    const coins = [address(this.usd), address(this.eur)]
    const done = await this.chain.send(
      hand,
      call(
        router,
        'add_liquidity',
        ...coins,
        ...[usd, eur, 0n, 0n].map(i128),
        address(hand.publicKey()),
        u64(BigInt(Math.floor(Date.now() / 1_000) + 300)),
      ),
    )
    this.say('lab', 'setup', `Soroswap's router made a pool and put ${units(usd)} ODUSD and ${units(eur)} ODEUR into it`, done.hash)
    const pair = (await this.chain.read(factory, 'get_pair', ...coins)) as string
    const venue = await this.create('soroswap-venue', 'our adapter for that pool', address(pair), bytes(SOROSWAP_CODE.pair))
    const made = { factory, router, pair, venue }
    this.#soroswaps.push(made)
    return made
  }
  async feed(name: string, price = UNIT) {
    const hand = await this.hand()
    // Its age is counted from before we asked. On a slow connection the answer comes long after the price was set.
    const setAt = Date.now()
    const id = await this.create('lab-feed', name, address(hand.publicKey()), i128(price))
    this.#prices.push({ feed: id, price, ageSeconds: 0, setAt })
    return id
  }

  /** Rules of its own, checked by the same guard the public lap uses. */
  async route(name: string, feeds: string[], pools: string[], back = false, mostLossBps = 300) {
    const id = `X${this.seed.slice(0, 10)}_${name}`
    const rule = struct({
      token_in: address(back ? this.eur : this.usd),
      token_out: address(back ? this.usd : this.eur),
      venues: list(pools.map(p => struct({ address: address(p), code: bytes(this.#code[p] ?? this.manifest.code['lab-pool']!) }))),
      feeds: list(feeds.map(address)),
      max_amount_in: i128(200_000n * UNIT),
      window_budget: i128(2_000_000n * UNIT),
      window_ledgers: u32(720),
      max_loss_bps: u32(mostLossBps),
      max_feed_age_secs: u64(60n),
      max_feed_gap_bps: u32(150),
    })
    const done = await (this.#o.adminChain ?? this.chain).send(
      this.#o.keys.admin,
      call(this.manifest.policy, 'publish_policy', symbol(id), rule),
    )
    this.say(
      'lab',
      'setup',
      `Published the rules: lose at most ${mostLossBps / 100}%, with two prices under 60 seconds old that agree within 1.5%`,
      done.hash,
    )
    this.chain.notBefore(done.ledger)
    return id
  }

  // Faults.

  #ours(contract: string) {
    const known = Object.values(this.made).includes(contract)
    const shared = JSON.stringify(this.manifest).includes(contract)
    if (!known || shared) throw new Error(`refusing to break ${contract}: this experiment did not make it`)
  }
  async break(contract: string, method: string, args: xdr.ScVal[], text: string, what: 'fault' | 'restore' | 'setup' = 'fault') {
    this.#ours(contract)
    const done = await this.chain.send(await this.hand(), call(contract, method, ...args))
    this.say('lab', what, text, done.hash)
    return done
  }
  restore(contract: string, method: string, args: xdr.ScVal[], text: string) {
    return this.break(contract, method, args, text, 'restore')
  }

  async price(feed: string, price: bigint, ageSeconds: number, text: string, what: 'fault' | 'restore') {
    const known = this.#prices.find(p => p.feed === feed)
    if (!known) throw new Error('that is not one of our price feeds')
    Object.assign(known, { price, ageSeconds, setAt: Date.now() })
    await this.break(feed, 'set', [i128(price), u64(BigInt(ageSeconds))], text, what)
  }
  /**
   * Healthy feeds go stale after a minute, so they are set again to what they already say. A delayed feed stays delayed.
   * `anyway` is for when our guard already called them too old.
   */
  async fresh(anyway = false) {
    const hand = await this.hand()
    for (const p of this.#prices) {
      if (p.ageSeconds || (!anyway && Date.now() - p.setAt < 20_000)) continue
      const setAt = Date.now()
      await this.chain.send(hand, call(p.feed, 'set', i128(p.price), u64(0n)))
      p.setAt = setAt
    }
  }

  // Trading.

  async holds(owner: string) {
    const [usd, eur] = await Promise.all([this.chain.balance(this.usd, owner), this.chain.balance(this.eur, owner)])
    return { usd, eur }
  }
  /** What a pool holds: the dollars first, then the euros. */
  async reserves(pool: string) {
    const pair = this.#soroswaps.find(s => s.venue === pool)?.pair
    if (pair) {
      const [first, both] = await Promise.all([this.chain.read(pair, 'token_0'), this.chain.read(pair, 'get_reserves')])
      const [a, b] = both as [bigint, bigint]
      return (first === this.usd ? [a, b] : [b, a]).join()
    }
    return ((await this.chain.read(pool, 'reserves')) as [bigint, bigint]).join()
  }

  async order(o: Order, anyway = false) {
    await this.fresh(anyway)
    const [nonce, ledger, revision] = await Promise.all([
      this.chain.read(this.manifest.guard, 'next_nonce', address(o.owner)) as Promise<bigint>,
      this.chain.ledger(),
      this.chain.read(this.manifest.policy, 'active_policy', symbol(o.route)).then(found => (found as [number, unknown])[0]),
    ])
    const [token_in, token_out] = o.back ? [this.eur, this.usd] : [this.usd, this.eur]
    return intent({
      owner: o.owner,
      recipient: o.owner,
      route: o.route,
      revision,
      venue: o.venue,
      token_in,
      token_out,
      amount_in: o.amount,
      min_out: o.atLeast ?? 0n,
      nonce,
      expires_ledger: ledger + 20,
    })
  }

  /** A trade straight with the exchange, protected the usual way: ask for its price, and accept up to 0.5% less. */
  async careless(who: Keypair, pool: string, amount: bigint) {
    const me = address(who.publicKey())
    const quote = (await this.chain.read(pool, 'quote', address(this.usd), i128(amount))) as bigint
    const atLeast = (quote * 9_950n) / 10_000n
    return this.chain.send(who, call(pool, 'swap', me, address(this.usd), i128(amount), i128(atLeast), me))
  }

  /** Runs one trade through the guard and checks what really arrived. */
  async guarded(arm: Arm, who: Keypair, o: Omit<Order, 'owner'>, expected: bigint, text: string) {
    const { guard } = this.manifest
    const before = await this.holds(who.publicKey())
    const done = await untilInTime(guard, async first => {
      const order = await this.order({ ...o, owner: who.publicKey() }, !first)
      return this.chain.send(who, call(guard, 'execute_exact_in', order))
    })
    const after = await this.holds(who.publicKey())
    const got = o.back ? after.usd - before.usd : after.eur - before.eur
    this.say(arm, 'act', `${text}: sent ${units(o.amount)}, received ${units(got)}`, done.hash)
    this.check(arm, `${text}: amount received`, units(expected), units(got), 'settled', done.hash)
    return { got, hash: done.hash }
  }

  /** Asks the guard, and has it write its refusal on Stellar. Nothing may move. */
  refused(arm: Arm, who: Keypair, o: Omit<Order, 'owner'>, code: number, text: string) {
    return this.answered(arm, who, o, code, text)
  }
  /** The same, when the answer may also be yes. That is code 0, and asking still moves nothing. */
  async answered(arm: Arm, who: Keypair, o: Omit<Order, 'owner'>, code: number, text: string) {
    const state = async () =>
      JSON.stringify([await this.holds(who.publicKey()), await this.reserves(o.venue)], (_, v) => (typeof v === 'bigint' ? `${v}` : v))
    const { guard } = this.manifest
    const order = await untilInTime(guard, async first => {
      const order = await this.order({ ...o, owner: who.publicKey() }, !first)
      // Asked once before it is written down, so that an answer that only came too late can be asked for again.
      if (!tooLate(code)) await unlessTooLate(guard, this.chain.read(guard, 'preview', order))
      return order
    })
    const before = await state()
    const done = await this.chain.send(who, call(guard, 'check_and_record', order))
    const said = this.answer(arm, `${text}: ${code ? 'refused with code' : 'allowed (code 0)'}`, code, done)
    this.say(arm, 'act', `${text}: ${said ? `refused with code ${said} (${REASONS[said] ?? 'unknown'})` : 'allowed'}`, done.hash)
    this.check(arm, `${text}: nothing moved`, before, await state(), 'read')
  }

  /** Signs now, to be sent later. The world may change in between, which is the point. */
  async signed(who: Keypair, operation: xdr.Operation): Promise<Signed> {
    return this.chain.sign(await this.chain.simulate(who.publicKey(), operation), who)
  }

  /** Sends something already signed that must now fail, and proves the network undid all of it. */
  async undone(arm: Arm, signed: Signed, state: () => Promise<unknown>, text: string, code: number) {
    const before = plain(await state())
    const outcome = await this.chain.submit(signed)
    this.say(arm, 'act', `${text}: the network ran it and undid it`, signed.hash)
    this.check(arm, `${text}: result on Stellar`, 'failed', outcome.status, 'failed on-chain', signed.hash)
    const reason = await this.chain.failureCode(signed.hash)
    if (reason) this.inTime(code, reason)
    this.check(arm, `${text}: the reason on Stellar is code`, code, reason, 'failed on-chain', signed.hash)
    this.check(arm, `${text}: balances and pools are exactly as before`, before, plain(await state()), 'read')
  }

  /** The reason the network would give right now. Zero means it would work. `wanted` is the reason that this story is about. */
  async codeFor(who: Keypair, operation: xdr.Operation, wanted: number): Promise<number> {
    try {
      await this.chain.simulate(who.publicKey(), operation)
      return 0
    } catch (error) {
      if (error instanceof Refused && error.code) return this.inTime(wanted, error.code)
      throw error
    }
  }
}

export const plain = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v))
/** Zero means the guard said yes. */
/** Every refusal an experiment can meet, in plain words. */
export const REASONS: Record<number, string> = {
  ...REASONS_GUARD,
  102: 'withdrawals are closed',
  203: 'the message is not approved yet',
  204: 'it was already delivered',
}

/** The answers that only say that we were too slow. Laps are reported by us too, so an old one is no different from an old price. */
function lateness(code: number): string | null {
  const why = code === 22 ? 'the last lap we reported was too old by then' : tooLate(code)
  return why && `our connection was too slow for this: ${why}`
}
/** Why an experiment stopped half way, in words. A coin uses the same numbers for other things, so its own message is kept. */
export function whyStopped(error: unknown, m: Pick<Manifest, 'assets'>): string {
  const code = error instanceof Refused && !Object.values(m.assets).includes(error.by ?? '') ? error.code : undefined
  const why = code ? (lateness(code) ?? (REASONS[code] && `something was refused that should have gone through: ${REASONS[code]}`)) : null
  return why || String((error as Error).message ?? error).slice(0, 400)
}
