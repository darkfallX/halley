import { createHash, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { Address, Asset, Operation, type xdr } from '@stellar/stellar-sdk'
import type { Manifest } from '@orbit/routes'
import { type Chain, TESTNET, address, bytes, call, i128, list, struct, symbol, u32, u64 } from '@orbit/stellar'
import { ROLES, type loadKeys, publicKeyOf } from '@orbit/keys'
import { ROUTES, SOROSWAP, USDC, XLM } from '@orbit/journeys'

const UNIT = 10_000_000n

/** How many steps `setUp` reports. */
export const STEPS = 51

type Options = {
  chain: Chain
  keys: Awaited<ReturnType<typeof loadKeys>>
  /** Fingerprints of code that is on the network already. Used when this computer has not built the contracts. */
  stored: Record<string, string>
  onStep?: (name: string, result: string, count: number) => void
  /** Where finished steps are written down. */
  progress?: string
}

/**
 * Makes everything Halley needs on the test network, with free test money. It can be stopped and run again: a step is
 * skipped only if it was finished before with exactly the same inputs.
 */
export async function setUp({
  chain,
  keys,
  stored,
  onStep = () => {},
  progress = '.data/deploy-progress.json',
}: Options): Promise<Manifest> {
  const done: Record<string, { result: string; inputs: string }> = JSON.parse(await readFile(progress, 'utf8').catch(() => '{}'))

  let count = 0
  async function once(name: string, inputs: string, work: () => Promise<string>) {
    if (done[name]?.inputs !== inputs) {
      done[name] = { result: await work(), inputs }
      writeFileSync(progress, JSON.stringify(done, null, 2)) // at once, because several steps run side by side
    }
    onStep(name, done[name].result, ++count)
    return done[name].result
  }
  const fingerprint = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16)
  const { admin, issuer } = keys

  await Promise.all(
    ROLES.map(role =>
      once(`fund ${role}`, keys[role].publicKey(), async () => (await chain.fund(keys[role].publicKey()), keys[role].publicKey())),
    ),
  )
  const assets = { ODUSD: new Asset('ODUSD', issuer.publicKey()), ODEUR: new Asset('ODEUR', issuer.publicKey()) }
  await once('issue test assets', issuer.publicKey(), async () => {
    const all = Object.values(assets)
    const ops = [
      ...all.map(asset => Operation.changeTrust({ asset })),
      ...all.map(asset => Operation.payment({ source: issuer.publicKey(), destination: admin.publicKey(), asset, amount: '100000000' })),
    ]
    return (await chain.sendClassic([admin, issuer], ops)).hash
  })
  const token = async (code: keyof typeof assets) => {
    await once(
      `token contract ${code}`,
      issuer.publicKey(),
      async () => (await chain.send(admin, Operation.createStellarAssetContract({ asset: assets[code] }))).hash,
    )
    return assets[code].contractId(TESTNET.passphrase)
  }
  const [usd, eur] = [await token('ODUSD'), await token('ODEUR')]

  const upload = async (name: string) => {
    // Your own build comes first. Without one, the exact code we deployed is in the repository.
    const wasm = await readFile(`target/wasm32v1-none/release/${name.replace('-', '_')}.wasm`)
      .catch(() => readFile(`config/testnet/code/${name}.wasm`))
      .catch(() => null)
    const hash = wasm ? createHash('sha256').update(wasm).digest('hex') : stored[name]
    if (!hash) throw new Error(`the code of ${name} is not on the network yet. Build it first: pnpm contracts:build`)
    return once(`code ${name}`, hash, async () => {
      // Stellar wipes its test network a few times a year, and our code goes with it. Then it has to be put back.
      if (!(await chain.hasCode(hash))) {
        if (!wasm) throw new Error(`the code of ${name} is no longer on the network. Build it first: pnpm contracts:build`)
        await chain.send(admin, Operation.uploadContractWasm({ wasm }))
      }
      return hash
    })
  }
  // Anyone may create a contract, so several accounts do it side by side. What it belongs to is said in its arguments.
  const hands = [admin, keys.reporter1, keys.reporter2, keys.reporter3, keys.owner, keys.seller]
  let turn = 0
  const create = (name: string, code: string, ...constructorArgs: xdr.ScVal[]) =>
    once(`contract ${name}`, fingerprint(code, ...constructorArgs.map(a => a.toXDR('base64'))), async () => {
      const hand = hands[turn++ % hands.length]!
      const operation = Operation.createCustomContract({
        address: Address.fromString(hand.publicKey()),
        wasmHash: Buffer.from(code, 'hex'),
        salt: randomBytes(32),
        constructorArgs,
      })
      return String((await chain.send(hand, operation)).value)
    })
  const act = (name: string, contract: string, method: string, ...args: xdr.ScVal[]) =>
    once(
      name,
      fingerprint(contract, method, ...args.map(a => a.toXDR('base64'))),
      async () => (await chain.send(admin, call(contract, method, ...args))).hash,
    )

  const code: Record<string, string> = {}
  for (const name of [
    'lab-pool',
    'lab-feed',
    'lab-vault',
    'lab-bridge',
    'lab-shop',
    'orbit-policy',
    'orbit-guard',
    'orbit-registry',
    'orbit-consumer',
    'soroswap-venue',
    'agent-limit',
  ])
    code[name] = await upload(name)
  const boss = address(admin.publicKey())

  const feedsFor = (way: string) =>
    Promise.all(
      (['feeder1', 'feeder2'] as const).map(role =>
        create(`feed ${way}${role}`, code['lab-feed']!, address(keys[role].publicKey()), i128(UNIT)),
      ),
    )
  // Real apps are reached through one of these. The pool is the one Soroswap's own factory names, and its code is pinned.
  // After a wipe Soroswap can be missing for a while. Everything of our own still works without it.
  const pair = (await chain.code(SOROSWAP.factory))
    ? String(await chain.read(SOROSWAP.factory, 'get_pair', address(USDC.contract), address(XLM.contract)))
    : null
  const pairCode = pair && (await chain.code(pair))
  const reporters = [keys.reporter1, keys.reporter2, keys.reporter3].map(k => k.publicKey())
  const pool = async (name: string, depth: bigint) => {
    const at = await create(`pool ${name}`, code['lab-pool']!, boss, address(usd), address(eur))
    await act(`deposit ${name}`, at, 'deposit', i128(depth * UNIT), i128(depth * UNIT))
    return at
  }
  const [policy, A, B, C, feeds, out, home, venue, agentLimit, registry] = await Promise.all([
    create('policy', code['orbit-policy']!, boss),
    pool('A', 100_000n),
    pool('B', 1_000_000n),
    pool('C', 1_000_000n),
    feedsFor(''),
    pairCode ? feedsFor('out ') : [],
    pairCode ? feedsFor('home ') : [],
    pairCode ? create('soroswap venue', code['soroswap-venue']!, address(pair!), bytes(pairCode)) : null,
    create('agent limit', code['agent-limit']!),
    create('registry', code['orbit-registry']!, list(reporters.map(address)), u32(2), u32(17_280)),
  ])
  const pools = { A, B, C }
  const guard = await create('guard', code['orbit-guard']!, address(policy))
  await act('link guard', policy, 'set_guard', address(guard))
  const rule = (tokenIn: string, tokenOut: string, venues: string[]) =>
    struct({
      token_in: address(tokenIn),
      token_out: address(tokenOut),
      venues: list(venues.map(v => struct({ address: address(v), code: bytes(code['lab-pool']!) }))),
      feeds: list(feeds.map(address)),
      max_amount_in: i128(200_000n * UNIT),
      window_budget: i128(2_000_000n * UNIT),
      window_ledgers: u32(720),
      max_loss_bps: u32(300),
      max_feed_age_secs: u64(60n),
      max_feed_gap_bps: u32(150),
    })
  await act('policy OUT', policy, 'publish_policy', symbol('OUT'), rule(usd, eur, [A, B]))
  await act('policy HOME', policy, 'publish_policy', symbol('HOME'), rule(eur, usd, [C]))

  const priced = async (at: string, way: 'out' | 'home', own: string[], tokenIn: string, tokenOut: string, most: bigint) => {
    const base = {
      max_loss_bps: u32(300),
      max_feed_age_secs: u64(60n),
      max_feed_gap_bps: u32(150),
      window_ledgers: u32(720),
      max_amount_in: i128(most),
      window_budget: i128(most * 10n),
    }
    const terms = {
      token_in: address(tokenIn),
      token_out: address(tokenOut),
      venues: list([struct({ address: address(at), code: bytes(code['soroswap-venue']!) })]),
      feeds: list(own.map(address)),
    }
    await act(`policy ${ROUTES[way]}`, policy, 'publish_policy', symbol(ROUTES[way]), struct({ ...base, ...terms }))
    return own as [string, string]
  }
  const connected = venue && {
    venue,
    agentLimit,
    feeds: {
      out: await priced(venue, 'out', out, USDC.contract, XLM.contract, 100n * UNIT),
      home: await priced(venue, 'home', home, XLM.contract, USDC.contract, 1_000n * UNIT),
    },
  }

  const treasury = await create(
    'treasury',
    code['orbit-consumer']!,
    address(keys.owner.publicKey()),
    address(guard),
    address(registry),
    u32(720),
  )
  await act('fund treasury', usd, 'transfer', boss, address(treasury), i128(100_000n * UNIT))

  return {
    network: 'testnet',
    passphrase: TESTNET.passphrase,
    deployedAt: new Date().toISOString(),
    issuer: issuer.publicKey(),
    assets: { ODUSD: usd, ODEUR: eur },
    pools,
    feeds,
    policy,
    guard,
    registry,
    treasury,
    reporters,
    ...(connected ? { connected } : {}),
    code,
    evidenceKey: publicKeyOf(keys.evidence),
  }
}
