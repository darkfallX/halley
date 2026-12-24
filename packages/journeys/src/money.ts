import { Asset, Keypair, Operation, type xdr } from '@stellar/stellar-sdk'
import { formatUnits, parseUnits } from '@orbit/domain'
import { type Chain, TESTNET } from '@orbit/stellar'
import { AppFault } from './fault.ts'
import type { Step, Trip } from './trip.ts'

/** Everything here has seven decimals. */
export const ONE = 10_000_000n
export const units = (atoms: bigint) => formatUnits(atoms, 7).replace(/\.?0+$/, '')
export const amount = (atoms: bigint) => formatUnits(atoms, 7)

export type Coin = { code: string /** Null for XLM, which Stellar itself issues. */; issuer: string | null; contract: string }
const coin = (code: string, issuer: string | null): Coin => ({
  code,
  issuer,
  contract: (issuer ? new Asset(code, issuer) : Asset.native()).contractId(TESTNET.passphrase),
})
export const XLM = coin('XLM', null)
/** Circle's own test coins, from developers.circle.com/stablecoins. They are worth nothing. */
export const USDC = coin('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5')
export const EURC = coin('EURC', 'GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO')
export const coinId = (c: Coin) => (c.issuer ? `${c.code}:${c.issuer}` : 'XLM')
export const asset = (c: Coin) => (c.issuer ? new Asset(c.code, c.issuer) : Asset.native())

/** A new test account. Nobody keeps its key, and nothing in it has value. */
export const newAccount = (chain: Chain, ...holds: Coin[]) => ready(chain, Keypair.random(), ...holds)
/** Doing this twice to the same account does no harm. */
async function ready(chain: Chain, account: Keypair, ...holds: Coin[]): Promise<Keypair> {
  await chain.fund(account.publicKey())
  if (holds.length)
    await chain.sendClassic(
      [account],
      holds.map(c => Operation.changeTrust({ asset: asset(c) })),
    )
  return account
}

export async function horizon<T>(path: string): Promise<T | null> {
  for (let tries = 1; ; tries++) {
    try {
      const answer = await fetch(TESTNET.horizon + path, { signal: AbortSignal.timeout(20_000) })
      if (answer.status === 404) return null
      if (answer.ok) return (await answer.json()) as T
      throw new Error(`Horizon answered ${answer.status}`)
    } catch (error) {
      if (tries === 5) throw error
      await new Promise(done => setTimeout(done, 400 * 2 ** tries))
    }
  }
}

/** The first step of a trip: one test dollar, handed over by the trip before, or bought new. */
export async function takeDollar(trip: Trip, ...alsoHolds: Coin[]): Promise<{ who: Keypair; atoms: bigint }> {
  const given = trip.dollar
  const who = given ? await ready(trip.chain, given.account, USDC, ...alsoHolds) : await newAccount(trip.chain, USDC, ...alsoHolds)
  const atoms = await trip.step('dollar', async step => {
    if (!given?.atoms) return buyExactly(step, who, USDC, ONE).then(() => ONE)
    const held = await trip.chain.balance(USDC.contract, who.publicKey())
    await step.see({
      handedOver: `${units(given.atoms)} USDC`,
      account: who.publicKey(),
      setAsideEarlier: `${units(held - given.atoms)} USDC`,
    })
    step.check('the dollar from the trip before is here', true, held >= given.atoms, 'read')
    return given.atoms
  })
  trip.arrived(who.publicKey(), atoms)
  return { who, atoms }
}

type RawAsset = { asset_type: string; asset_code?: string; asset_issuer?: string }
type RawPath = { source_amount: string; destination_amount: string; path: RawAsset[] }
export type Way = { send: bigint; receive: bigint; through: Asset[]; names: string }
/** Stellar allows at most this many coins in between. */
const MOST_HOPS = 5

const query = (prefix: string, c: Coin) =>
  c.issuer
    ? `${prefix}_asset_type=credit_alphanum${c.code.length > 4 ? 12 : 4}&${prefix}_asset_code=${c.code}&${prefix}_asset_issuer=${c.issuer}`
    : `${prefix}_asset_type=native`
const list = (c: Coin) => (c.issuer ? `${c.code}:${c.issuer}` : 'native')

/** The best way through Stellar's own exchange, or null if there is none. Only an estimate: the trade itself must carry a limit. */
export async function bestWay(
  from: Coin,
  to: Coin,
  o: { send: bigint } | { receive: bigint },
): Promise<{ way: Way | null; raw: RawPath[] }> {
  const page = await horizon<{ _embedded: { records: RawPath[] } }>(
    'send' in o
      ? `/paths/strict-send?${query('source', from)}&source_amount=${amount(o.send)}&destination_assets=${list(to)}`
      : `/paths/strict-receive?source_assets=${list(from)}&${query('destination', to)}&destination_amount=${amount(o.receive)}`,
  )
  const raw = page?._embedded.records ?? []
  const ways = raw
    .filter(p => p.path.length <= MOST_HOPS)
    .map(p => ({
      send: parseUnits(p.source_amount, 7),
      receive: parseUnits(p.destination_amount, 7),
      through: p.path.map(a => (a.asset_type === 'native' ? Asset.native() : new Asset(a.asset_code!, a.asset_issuer!))),
      names: [from.code, ...p.path.map(a => a.asset_code ?? 'XLM'), to.code].join(' > '),
    }))
    .filter(w => w.receive > 0n && w.send > 0n)
  const better = (a: Way, b: Way) => ('send' in o ? b.receive > a.receive : b.send < a.send)
  return { way: ways.length ? ways.reduce((a, b) => (better(a, b) ? b : a)) : null, raw: raw.slice(0, 5) }
}

type RawAccount = {
  balances: {
    asset_type: string
    asset_code?: string
    asset_issuer?: string
    balance: string
    selling_liabilities?: string
    is_authorized?: boolean
    limit?: string
  }[]
  subentry_count: number
  num_sponsoring: number
  num_sponsored: number
}
/** Checked against Stellar's own record before a trade: can this account hold the coin, and could it trade with itself? */
export async function readiness(owner: string, to: Coin) {
  const [account, offers] = await Promise.all([
    horizon<RawAccount>(`/accounts/${owner}`),
    horizon<{ _embedded: { records: unknown[] } }>(`/accounts/${owner}/offers?limit=1`),
  ])
  if (!account) throw new Error(`Horizon does not know ${owner} yet`)
  const native = account.balances.find(b => b.asset_type === 'native')!
  const line = account.balances.find(b => b.asset_code === to.code && b.asset_issuer === to.issuer)
  // Stellar keeps half an XLM for the account's own existence, twice, and once more for each thing it holds.
  const kept = BigInt(2 + account.subentry_count + account.num_sponsoring - account.num_sponsored) * (ONE / 2n)
  return {
    canHold: !to.issuer || !!line?.is_authorized,
    ownOffers: offers?._embedded.records.length ?? 0,
    freeXlm: parseUnits(native.balance, 7) - parseUnits(native.selling_liabilities ?? '0', 7) - kept,
  }
}

/** Buys an exact amount of a coin with test XLM, paying at most 1% over the estimate. */
export async function buyExactly(step: Step, who: Keypair, to: Coin, atoms: bigint) {
  const { way, raw } = await bestWay(XLM, to, { receive: atoms })
  if (!way) throw new AppFault(`nobody on Stellar's test exchange sells ${to.code}`)
  const sendMax = (way.send * 101n) / 100n + 1n
  await step.see({ way: way.names, estimate: `${units(way.send)} XLM`, atMost: `${units(sendMax)} XLM`, offered: raw })
  const { changed } = await step.send({
    from: who,
    classic: [
      Operation.pathPaymentStrictReceive({
        sendAsset: asset(XLM),
        sendMax: amount(sendMax),
        destination: who.publicKey(),
        destAsset: asset(to),
        destAmount: amount(atoms),
        path: way.through,
      }),
    ],
    watch: [
      [who.publicKey(), XLM],
      [who.publicKey(), to],
    ],
    protectedBy: "Stellar's own limit: it could not cost more than the maximum we signed",
  })
  step.check(`${to.code} received`, units(atoms), units(changed[1]!), 'settled')
  return changed[0]!
}

/** Sells exactly this much, and refuses less than 99% of the estimate. The limit is part of the transaction, so the network keeps it. */
export async function sellExactly(step: Step, who: Keypair, from: Coin, to: Coin, atoms: bigint, way: Way): Promise<bigint> {
  const least = (way.receive * 99n) / 100n || 1n
  step.note({ way: way.names, estimate: `${units(way.receive)} ${to.code}`, atLeast: `${units(least)} ${to.code}` })
  const { changed } = await step.send({
    from: who,
    classic: [strictSend(who.publicKey(), from, to, atoms, least, way.through)],
    watch: [
      [who.publicKey(), from],
      [who.publicKey(), to],
    ],
    protectedBy: "Stellar's own limit: the smallest amount we would accept is inside the transaction",
  })
  step.check(`${from.code} sent`, units(atoms), units(-changed[0]!), 'settled')
  step.check('at least the smallest amount arrived', true, changed[1]! >= least, 'settled')
  return changed[1]!
}
export const strictSend = (who: string, from: Coin, to: Coin, atoms: bigint, least: bigint, through: Asset[]): xdr.Operation =>
  Operation.pathPaymentStrictSend({
    sendAsset: asset(from),
    sendAmount: amount(atoms),
    destination: who,
    destAsset: asset(to),
    destMin: amount(least),
    path: through,
  })
