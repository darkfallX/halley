import { createHash, createHmac } from 'node:crypto'
import { type Chain, TESTNET, address, bytes, call, i128, list, struct, symbol, u32, u64 } from '@orbit/stellar'
import { Address, Asset, Keypair, Operation, xdr } from '@stellar/stellar-sdk'

/** The public addresses of one private copy of the route. */
export type Copy = {
  id: string
  /** Issues both coins, and is the only administrator of the pools, the prices and the rules. This is what the visitor takes over. */
  boss: string
  /** Carries the dollar. */
  carrier: string
  /** An ordinary payer, who does not ask us. */
  payer: string
  coins: { usd: string; eur: string }
  pools: { A: string; C: string }
  prices: [string, string]
  policy: string
  guard: string
  /** A contract that asks the registry before it trades. */
  treasury: string
  routes: { out: string; home: string }
}
export type Pockets = { boss: Keypair; carrier: Keypair; payer: Keypair }

/** What all copies share: where the dollar's last lap is reported, who reports it, and who runs the treasuries. */
export type Office = { registry: string; reporters: Keypair[]; treasurer: Keypair }

export const UNIT = 10_000_000n
const DEPTH = 100_000n * UNIT
/** The first lap of a copy carries this much, and so do the payer and the treasury. */
export const HUNDRED = 100n * UNIT
/** What the carrier keeps of both coins, so that it is never short of money. */
const FLOAT = 5n * UNIT
/** The rules of every copy. A price may be a day old here, because nobody can refresh it once the visitor is in charge. */
export const RULES = { maxLossBps: 300, maxPriceAgeSeconds: 86_400, maxGapBps: 150 }
const XLM = { boss: '12', carrier: '12', payer: '12' }
/** A report about a copy stays good for a day, which is longer than any copy is kept. */
const REPORT_LIFE = 17_280

/** Worked out from our own key and a name, so nothing secret has to be kept, and a restart changes nothing. */
const pocket = (master: Keypair, name: string) =>
  Keypair.fromRawEd25519Seed(createHmac('sha256', master.rawSecretKey()).update(`blind/${name}`).digest())
export const pocketsOf = (master: Keypair, id: string): Pockets => ({
  boss: pocket(master, `${id}/boss`),
  carrier: pocket(master, `${id}/carrier`),
  payer: pocket(master, `${id}/payer`),
})
/** Pays for the new accounts, in test XLM. When one is empty, the next one takes over. */
export const bankOf = (master: Keypair, n: number) => pocket(master, `bank/${n}`)

const saltOf = (name: string) => createHash('sha256').update(name).digest()
/** Where a contract will be. Its address is known before it exists, so others can name it at once. */
function addressOf(maker: string, name: string) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: createHash('sha256').update(TESTNET.passphrase).digest(),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(maker).toScAddress(), salt: saltOf(name) }),
      ),
    }),
  )
  return Address.contract(createHash('sha256').update(preimage.toXDR()).digest()).toString()
}
async function create(chain: Chain, maker: Keypair, code: string, name: string, ...constructorArgs: xdr.ScVal[]) {
  const operation = Operation.createCustomContract({
    address: Address.fromString(maker.publicKey()),
    wasmHash: Buffer.from(code, 'hex'),
    salt: saltOf(name),
    constructorArgs,
  })
  const made = await chain.send(maker, operation)
  if (made.value !== addressOf(maker.publicKey(), name)) throw new Error(`${name} was made at another address than expected`)
}

/** Opens what all copies share, once. Asked again, it finds everything where it left it. */
export async function openOffice(chain: Chain, master: Keypair, code: Record<string, string>, bank: Keypair): Promise<Office> {
  const reporters = [1, 2, 3].map(n => pocket(master, `reporter/${n}`))
  const office = { registry: addressOf(reporters[0]!.publicKey(), 'registry'), reporters, treasurer: pocket(master, 'treasurer') }
  if (await chain.code(office.registry)) return office
  const people = [...reporters, office.treasurer]
  const opened = await chain.sendClassic(
    [bank],
    people.map(p => Operation.createAccount({ destination: p.publicKey(), startingBalance: '500' })),
  )
  chain.notBefore(opened.ledger)
  const list3 = list(reporters.map(r => address(r.publicKey())))
  await create(chain, reporters[0]!, code['orbit-registry']!, 'registry', list3, u32(2), u32(REPORT_LIFE))
  return office
}

export type Workshop = { chain: Chain; code: Record<string, string>; master: Keypair; bank: Keypair; office: Office }

/**
 * Makes one copy of the route: its own coins, pools, prices, rules, guard and treasury. The code is the same, byte for byte, as in
 * the public orbit, and nothing here can reach that one.
 */
export async function makeCopy({ chain, code, master, bank, office }: Workshop, id: string): Promise<Copy> {
  const { boss, carrier, payer } = pocketsOf(master, id)
  const [usd, eur] = [new Asset('ODUSD', boss.publicKey()), new Asset('ODEUR', boss.publicKey())]
  const coins = { usd: usd.contractId(TESTNET.passphrase), eur: eur.contractId(TESTNET.passphrase) }

  const holds = (who: Keypair, asset: Asset, atoms: bigint) => [
    Operation.changeTrust({ source: who.publicKey(), asset }),
    Operation.payment({ source: boss.publicKey(), destination: who.publicKey(), asset, amount: String(atoms / UNIT) }),
  ]
  const opened = await chain.sendClassic(
    [bank, boss, carrier, payer],
    [
      Operation.createAccount({ destination: boss.publicKey(), startingBalance: XLM.boss }),
      Operation.createAccount({ destination: carrier.publicKey(), startingBalance: XLM.carrier }),
      Operation.createAccount({ destination: payer.publicKey(), startingBalance: XLM.payer }),
      // An issuer may freeze an owner, as the issuers of real dollars can.
      Operation.setOptions({ source: boss.publicKey(), setFlags: 2 }),
      ...holds(carrier, usd, FLOAT + HUNDRED),
      ...holds(carrier, eur, FLOAT),
      // Enough to pay twice, because each payment is tried both ways.
      ...holds(payer, usd, 2n * HUNDRED),
      ...holds(payer, eur, 2n * HUNDRED),
    ],
  )
  chain.notBefore(opened.ledger)

  const at = (maker: Keypair, what: string) => addressOf(maker.publicKey(), `${id}/${what}`)
  const make = (maker: Keypair, kind: string, what: string, ...args: xdr.ScVal[]) =>
    create(chain, maker, code[kind]!, `${id}/${what}`, ...args)
  const route = saltOf(id).toString('hex').slice(0, 12)
  const copy: Copy = {
    id,
    boss: boss.publicKey(),
    carrier: carrier.publicKey(),
    payer: payer.publicKey(),
    coins,
    pools: { A: at(carrier, 'Pool A'), C: at(payer, 'Pool C') },
    prices: [at(carrier, 'Price 1'), at(payer, 'Price 2')],
    policy: at(boss, 'policy'),
    guard: at(payer, 'guard'),
    treasury: at(carrier, 'treasury'),
    routes: { out: `B${route}_OUT`, home: `B${route}_HOME` },
  }
  const chief = address(copy.boss)
  const rules = (name: string, pool: string, from: string, to: string) =>
    chain.send(
      boss,
      call(
        copy.policy,
        'publish_policy',
        symbol(name),
        struct({
          token_in: address(from),
          token_out: address(to),
          venues: list([struct({ address: address(pool), code: bytes(code['lab-pool']!) })]),
          feeds: list(copy.prices.map(address)),
          max_amount_in: i128(200_000n * UNIT),
          window_budget: i128(2_000_000n * UNIT),
          window_ledgers: u32(720),
          max_loss_bps: u32(RULES.maxLossBps),
          max_feed_age_secs: u64(BigInt(RULES.maxPriceAgeSeconds)),
          max_feed_gap_bps: u32(RULES.maxGapBps),
        }),
      ),
    )
  const pool = (maker: Keypair, letter: 'A' | 'C') =>
    make(maker, 'lab-pool', `Pool ${letter}`, chief, address(coins.usd), address(coins.eur))

  // An account can only do one thing at a time, so the work is shared out between three of them.
  await Promise.all([
    (async () => {
      await chain.send(carrier, Operation.createStellarAssetContract({ asset: usd }))
      await pool(carrier, 'A')
      await make(carrier, 'lab-feed', 'Price 1', chief, i128(UNIT))
      const [owner, checks, news] = [office.treasurer.publicKey(), copy.guard, office.registry].map(address)
      await make(carrier, 'orbit-consumer', 'treasury', owner!, checks!, news!, u32(REPORT_LIFE))
    })(),
    (async () => {
      await chain.send(payer, Operation.createStellarAssetContract({ asset: eur }))
      await pool(payer, 'C')
      await make(payer, 'lab-feed', 'Price 2', chief, i128(UNIT))
      await make(payer, 'orbit-guard', 'guard', address(copy.policy))
    })(),
    (async () => {
      await make(boss, 'orbit-policy', 'policy', chief)
      await chain.send(boss, call(copy.policy, 'set_guard', address(copy.guard)))
      await rules(copy.routes.out, copy.pools.A, coins.usd, coins.eur)
      await rules(copy.routes.home, copy.pools.C, coins.eur, coins.usd)
    })(),
  ])
  for (const at of [copy.pools.A, copy.pools.C]) await chain.send(boss, call(at, 'deposit', i128(DEPTH), i128(DEPTH)))
  await chain.send(boss, call(coins.usd, 'mint', address(copy.treasury), i128(2n * HUNDRED)))
  return copy
}
