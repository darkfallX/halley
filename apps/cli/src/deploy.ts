/** Deploys the whole lab to the test network. Safe to rerun: a step is skipped only if it was finished with exactly the same inputs. */
import { createHash, createPublicKey, randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { Address, Asset, Operation, type xdr } from '@stellar/stellar-sdk'
import type { Manifest } from '@orbit/routes'
import { TESTNET, address, bytes, call, connect, i128, list, struct, symbol, u32, u64 } from '@orbit/stellar'
import { ROLES, loadKeys } from '@orbit/keys'
import { ROUTES, SOROSWAP, USDC, XLM } from '@orbit/journeys'

const OUT = 'config/testnet/manifest.json'
const PROGRESS = '.data/deploy-progress.json'
const UNIT = 10_000_000n

const keys = await loadKeys()
const chain = await connect()
const done: Record<string, { result: string; inputs: string }> = JSON.parse(await readFile(PROGRESS, 'utf8').catch(() => '{}'))

async function once(name: string, inputs: string, work: () => Promise<string>) {
  if (done[name]?.inputs !== inputs) {
    done[name] = { result: await work(), inputs }
    await writeFile(PROGRESS, JSON.stringify(done, null, 2))
    console.log(`${name}: ${done[name].result}`)
  }
  return done[name].result
}
const fingerprint = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16)
const { admin, issuer } = keys

await Promise.all(ROLES.map(role => once(`fund ${role}`, keys[role].publicKey(), async () => (await chain.fund(keys[role].publicKey()), keys[role].publicKey()))))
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
  await once(`token contract ${code}`, issuer.publicKey(), async () => (await chain.send(admin, Operation.createStellarAssetContract({ asset: assets[code] }))).hash)
  return assets[code].contractId(TESTNET.passphrase)
}
const usd = await token('ODUSD')
const eur = await token('ODEUR')

const upload = async (name: string) => {
  const wasm = await readFile(`target/wasm32v1-none/release/${name.replace('-', '_')}.wasm`)
  const hash = createHash('sha256').update(wasm).digest('hex')
  return once(`code ${name}`, hash, async () => (await chain.send(admin, Operation.uploadContractWasm({ wasm })), hash))
}
const create = (name: string, code: string, ...constructorArgs: xdr.ScVal[]) =>
  once(`contract ${name}`, fingerprint(code, ...constructorArgs.map(a => a.toXDR('base64'))), async () => {
    const operation = Operation.createCustomContract({ address: Address.fromString(admin.publicKey()), wasmHash: Buffer.from(code, 'hex'), salt: randomBytes(32), constructorArgs })
    return String((await chain.send(admin, operation)).value)
  })
const act = (name: string, contract: string, method: string, ...args: xdr.ScVal[]) => once(name, fingerprint(contract, method, ...args.map(a => a.toXDR('base64'))), async () => (await chain.send(admin, call(contract, method, ...args))).hash)

const code: Record<string, string> = {}
for (const name of ['lab-pool', 'lab-feed', 'lab-vault', 'lab-bridge', 'lab-shop', 'orbit-policy', 'orbit-guard', 'orbit-registry', 'orbit-consumer', 'soroswap-venue', 'agent-limit']) code[name] = await upload(name)
const boss = address(admin.publicKey())

const pools: Record<string, string> = {}
for (const [name, depth] of [['A', 100_000n], ['B', 1_000_000n], ['C', 1_000_000n]] as const) {
  pools[name] = await create(`pool ${name}`, code['lab-pool']!, boss, address(usd), address(eur))
  await act(`deposit ${name}`, pools[name], 'deposit', i128(depth * UNIT), i128(depth * UNIT))
}
const feeds: string[] = []
for (const role of ['feeder1', 'feeder2'] as const) feeds.push(await create(`feed ${role}`, code['lab-feed']!, address(keys[role].publicKey()), i128(UNIT)))

const policy = await create('policy', code['orbit-policy']!, boss)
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
await act('policy OUT', policy, 'publish_policy', symbol('OUT'), rule(usd, eur, [pools.A!, pools.B!]))
await act('policy HOME', policy, 'publish_policy', symbol('HOME'), rule(eur, usd, [pools.C!]))

// Real apps are reached through these. The pool is the one Soroswap's own factory names, and its code is pinned.
const pair = String(await chain.read(SOROSWAP.factory, 'get_pair', address(USDC.contract), address(XLM.contract)))
const venue = await create('soroswap venue', code['soroswap-venue']!, address(pair), bytes((await chain.code(pair))!))
const agentLimit = await create('agent limit', code['agent-limit']!)
const priced = async (way: 'out' | 'home', tokenIn: string, tokenOut: string, most: bigint) => {
  const own: string[] = []
  for (const role of ['feeder1', 'feeder2'] as const) own.push(await create(`feed ${way} ${role}`, code['lab-feed']!, address(keys[role].publicKey()), i128(UNIT)))
  const base = { max_loss_bps: u32(300), max_feed_age_secs: u64(60n), max_feed_gap_bps: u32(150), window_ledgers: u32(720), max_amount_in: i128(most), window_budget: i128(most * 10n) }
  const terms = { token_in: address(tokenIn), token_out: address(tokenOut), venues: list([struct({ address: address(venue), code: bytes(code['soroswap-venue']!) })]), feeds: list(own.map(address)) }
  await act(`policy ${ROUTES[way]}`, policy, 'publish_policy', symbol(ROUTES[way]), struct({ ...base, ...terms }))
  return own as [string, string]
}
const connected = { venue, agentLimit, feeds: { out: await priced('out', USDC.contract, XLM.contract, 100n * UNIT), home: await priced('home', XLM.contract, USDC.contract, 1_000n * UNIT) } }

const reporters = [keys.reporter1, keys.reporter2, keys.reporter3].map(k => k.publicKey())
const registry = await create('registry', code['orbit-registry']!, list(reporters.map(address)), u32(2), u32(17_280))
const treasury = await create('treasury', code['orbit-consumer']!, address(keys.owner.publicKey()), address(guard), address(registry), u32(720))
await act('fund treasury', usd, 'transfer', boss, address(treasury), i128(100_000n * UNIT))

const manifest: Manifest = {
  network: 'testnet',
  passphrase: TESTNET.passphrase,
  deployedAt: new Date().toISOString(),
  issuer: issuer.publicKey(),
  assets: { ODUSD: usd, ODEUR: eur },
  pools: { A: pools.A!, B: pools.B!, C: pools.C! },
  feeds,
  policy,
  guard,
  registry,
  treasury,
  reporters,
  connected,
  code,
  evidenceKey: createPublicKey(keys.evidence).export({ type: 'spki', format: 'der' }).toString('base64'),
}
await writeFile(OUT, JSON.stringify(manifest, null, 2) + '\n')
console.log(`\nDeployed. Public addresses are in ${OUT}`)
