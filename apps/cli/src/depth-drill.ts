/**
 * Proves the fixed test case with real test trades. Every trial gets brand-new pools holding exactly the same amounts,
 * so nothing that happened before can affect it. Stop the server first: both use the same admin account.
 */
import { readManifest } from '@orbit/setup'
import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { constantProductOut, formatUnits, parseUnits } from '@orbit/domain'
import { loadKeys } from '@orbit/keys'
import { DEPTH_V1 } from '@orbit/market'
import { FeedKeeper, labCapacity, openAccount } from '@orbit/routes'
import { Refused, address, bytes, call, connect, i128, intent, list, struct, symbol, u32, u64 } from '@orbit/stellar'
import { Address, type Keypair, Operation } from '@stellar/stellar-sdk'

const m = await readManifest()
const [keys, chain] = [await loadKeys(), await connect()]
const { admin } = keys
const [usd, eur] = [m.assets.ODUSD, m.assets.ODEUR]
const u = (text: string) => parseUnits(text, 7)
const checks: { what: string; expected: string; found: string; ok: boolean; hash?: string }[] = []
function check(what: string, expected: bigint | string | number, found: bigint | string | number, hash?: string) {
  const ok = String(expected) === String(found)
  checks.push({ what, expected: String(expected), found: String(found), ok, ...(hash ? { hash } : {}) })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${found}${ok ? '' : `, expected ${expected}`}`)
}

async function freshPool(kind: 'A' | 'B' | 'C') {
  const made = await chain.send(
    admin,
    Operation.createCustomContract({
      address: Address.fromString(admin.publicKey()),
      wasmHash: Buffer.from(m.code['lab-pool']!, 'hex'),
      salt: randomBytes(32),
      constructorArgs: [address(admin.publicKey()), address(usd), address(eur)],
    }),
  )
  const id = String(made.value)
  const [x, y] = DEPTH_V1.pools[kind]
  await chain.send(admin, call(id, 'deposit', i128(x), i128(y)))
  return { id, kind }
}
const pools = {
  oneA: await freshPool('A'),
  oneC: await freshPool('C'),
  carelessA: await freshPool('A'),
  carelessC: await freshPool('C'),
  guardedA: await freshPool('A'),
  guardedB: await freshPool('B'),
  guardedC: await freshPool('C'),
}
for (const [name, p] of Object.entries(pools))
  check(
    `${name} starts with exactly the right amounts`,
    DEPTH_V1.pools[p.kind].join(),
    ((await chain.read(p.id, 'reserves')) as bigint[]).join(),
  )

console.log('\nAll 12 single trades, as the contracts quote them')
const golden: [string, string, string][] = [
  ['1', '0.9969900', '0.9969990'],
  ['100', '99.6006981', '99.6900609'],
  ['1000', '987.1580343', '996.0069810'],
  ['10000', '9066.1089388', '9871.5803439'],
  ['100000', '49924.8873309', '90661.0893880'],
  ['1000000', '90884.2297174', '499248.8733099'],
]
for (const [amount, a, b] of golden) {
  for (const [pool, want] of [
    [pools.guardedA, a],
    [pools.guardedB, b],
  ] as const)
    check(
      `Pool ${pool.kind}, ${amount} in`,
      want,
      formatUnits((await chain.read(pool.id, 'quote', address(usd), i128(u(amount)))) as bigint, 7),
    )
}

// A route of its own, so the public lap's rules are not touched.
const rule = (tokenIn: string, tokenOut: string, venues: string[]) =>
  struct({
    token_in: address(tokenIn),
    token_out: address(tokenOut),
    venues: list(venues.map(v => struct({ address: address(v), code: bytes(m.code['lab-pool']!) }))),
    feeds: list(m.feeds.map(address)),
    max_amount_in: i128(DEPTH_V1.maxAmount.ODUSD),
    window_budget: i128(10n * DEPTH_V1.maxAmount.ODUSD),
    window_ledgers: u32(720),
    max_loss_bps: u32(DEPTH_V1.stopLossBps),
    max_feed_age_secs: u64(60n),
    max_feed_gap_bps: u32(150),
  })
const outRevision = Number(
  (await chain.send(admin, call(m.policy, 'publish_policy', symbol('DEPTH_OUT'), rule(usd, eur, [pools.guardedA.id, pools.guardedB.id]))))
    .value,
)
const homeRevision = Number(
  (await chain.send(admin, call(m.policy, 'publish_policy', symbol('DEPTH_HOME'), rule(eur, usd, [pools.guardedC.id])))).value,
)

const feeds = new FeedKeeper(chain, m, [keys.feeder1, keys.feeder2])
const holds = async (who: Keypair) => `${await chain.balance(usd, who.publicKey())},${await chain.balance(eur, who.publicKey())}`
async function order(who: Keypair, pool: { id: string }, tokenIn: string, amount: bigint) {
  await feeds.fresh()
  const [nonce, ledger] = [(await chain.read(m.guard, 'next_nonce', address(who.publicKey()))) as bigint, await chain.ledger()]
  const out = tokenIn === usd
  return intent({
    owner: who.publicKey(),
    recipient: who.publicKey(),
    route: out ? 'DEPTH_OUT' : 'DEPTH_HOME',
    revision: out ? outRevision : homeRevision,
    venue: pool.id,
    token_in: tokenIn,
    token_out: out ? eur : usd,
    amount_in: amount,
    min_out: 0n,
    nonce,
    expires_ledger: ledger + 20,
  })
}
const unguarded = (who: Keypair, pool: { id: string }, tokenIn: string, amount: bigint) =>
  chain.send(who, call(pool.id, 'swap', address(who.publicKey()), address(tokenIn), i128(amount), i128(0n), address(who.publicKey())))

for (const [amount, a, c, back] of [
  ['1', pools.oneA, pools.oneC, '0.9939980'],
  ['10000', pools.carelessA, pools.carelessC, '8957.9405877'],
] as const) {
  console.log(`\n${amount} round trip with no protection, Pool A then Pool C`)
  const who = await openAccount(chain, m, admin, u(amount))
  await unguarded(who, a, usd, u(amount))
  const home = await unguarded(who, c, eur, await chain.balance(eur, who.publicKey()))
  check(`${amount} came back as`, back, formatUnits(await chain.balance(usd, who.publicKey()), 7), home.hash)
}

console.log('\n10,000 with the guard')
const careful = await openAccount(chain, m, admin, u('10000'))
const before = await holds(careful)
const no = await chain.send(careful, call(m.guard, 'check_and_record', await order(careful, pools.guardedA, usd, u('10000'))))
check('the guard refuses Pool A', 'Refused,14', String(no.value), no.hash)
check('nothing moved', before, await holds(careful))
const out = await chain.send(careful, call(m.guard, 'execute_exact_in', await order(careful, pools.guardedB, usd, u('10000'))))
check('the other way out is Pool B', '9871.5803439', formatUnits(await chain.balance(eur, careful.publicKey()), 7), out.hash)
const home = await chain.send(
  careful,
  call(m.guard, 'execute_exact_in', await order(careful, pools.guardedC, eur, await chain.balance(eur, careful.publicKey()))),
)
check('10000 came back as', '9746.0453596', formatUnits(await chain.balance(usd, careful.publicKey()), 7), home.hash)

console.log('\nThe exact edge of Pool A')
const answer = (await labCapacity('ODUSD', 'ODEUR')).candidates.find(c => c.id === 'A')!
const [edge, over] = [BigInt(answer.largestPassing!), BigInt(answer.firstFailing!)]
check('the edge is one step wide', edge + 1n, over)
const bold = await openAccount(chain, m, admin, over)
const refused = await chain.send(bold, call(m.guard, 'check_and_record', await order(bold, pools.guardedA, usd, over)))
check(`the guard refuses ${formatUnits(over, 7)}`, 'Refused,14', String(refused.value), refused.hash)
const code = await chain.simulate(bold.publicKey(), call(m.guard, 'execute_exact_in', await order(bold, pools.guardedA, usd, over))).then(
  () => 0,
  e => (e instanceof Refused ? e.code : Promise.reject(e)),
)
check('and will not run it either', 14, code ?? -1)
const [x, y] = DEPTH_V1.pools.A
const done = await chain.send(bold, call(m.guard, 'execute_exact_in', await order(bold, pools.guardedA, usd, edge)))
check(
  `the guard allows ${formatUnits(edge, 7)}, and it pays`,
  constantProductOut(edge, x, y),
  await chain.balance(eur, bold.publicKey()),
  done.hash,
)
check('one step was left over', 1, await chain.balance(usd, bold.publicKey()))

const failed = checks.filter(c => !c.ok).length
await mkdir('evidence/capacity', { recursive: true })
await writeFile(
  'evidence/capacity/depth-v1.json',
  JSON.stringify({ network: 'testnet', at: new Date().toISOString(), pools, guard: m.guard, checks }, null, 1) + '\n',
)
console.log(`\n${checks.length - failed} of ${checks.length} match. Saved in evidence/capacity/depth-v1.json`)
process.exitCode = failed ? 1 : 0
