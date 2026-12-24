/**
 * Puts real moments from both incidents in front of our own contracts on the test network, using new pools and feeds that
 * hold the recorded prices. Each moment is traded twice: once with no protection and once through the guard.
 * Nothing touches the real network or the contracts that were attacked. Stop the server first: both use the same admin account.
 */
import { readManifest } from '@orbit/setup'
import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { formatUnits } from '@orbit/domain'
import { type Scenario, guardPrice, load, scenarios } from '@orbit/history'
import { loadKeys } from '@orbit/keys'
import { openAccount } from '@orbit/routes'
import { address, bytes, call, connect, i128, intent, list, struct, symbol, u32, u64 } from '@orbit/stellar'
import { Address, Operation, type xdr } from '@stellar/stellar-sdk'

const m = await readManifest()
const [keys, chain] = [await loadKeys(), await connect()]
const { admin } = keys
const [usd, coin] = [m.assets.ODUSD, m.assets.ODEUR]
const me = address(admin.publicKey())

async function create(kind: 'lab-pool' | 'lab-feed', ...constructorArgs: xdr.ScVal[]) {
  const made = await chain.send(
    admin,
    Operation.createCustomContract({
      address: Address.fromString(admin.publicKey()),
      wasmHash: Buffer.from(m.code[kind]!, 'hex'),
      salt: randomBytes(32),
      constructorArgs,
    }),
  )
  return String(made.value)
}
const feeds = [await create('lab-feed', me, i128(1n)), await create('lab-feed', me, i128(1n))]

async function run(s: Scenario) {
  const [tokenIn, tokenOut] = s.buys ? [usd, coin] : [coin, usd]
  const pools: string[] = []
  // One pool each, holding exactly the same, so the first trade cannot change the second.
  for (let i = 0; i < 2; i++) {
    const pool = await create('lab-pool', me, address(usd), address(coin))
    await chain.send(admin, call(pool, 'deposit', i128(BigInt(s.pool[0])), i128(BigInt(s.pool[1]))))
    pools.push(pool)
  }
  const amount = BigInt(s.amount)
  const rule = struct({
    token_in: address(tokenIn),
    token_out: address(tokenOut),
    venues: list([struct({ address: address(pools[1]!), code: bytes(m.code['lab-pool']!) })]),
    feeds: list(feeds.map(address)),
    max_amount_in: i128(amount * 10n),
    window_budget: i128(amount * 100n),
    window_ledgers: u32(720),
    max_loss_bps: u32(300),
    max_feed_age_secs: u64(60n),
    max_feed_gap_bps: u32(150),
  })
  const route = s.buys ? 'PAST_BUY' : 'PAST_SELL'
  const revision = Number((await chain.send(admin, call(m.policy, 'publish_policy', symbol(route), rule))).value)

  const who = await openAccount(chain, m, admin, s.buys ? amount * 2n : 1n)
  const owner = who.publicKey()
  if (!s.buys) await chain.send(admin, call(coin, 'transfer', me, address(owner), i128(amount * 2n)))
  const holds = async () => [await chain.balance(tokenIn, owner), await chain.balance(tokenOut, owner)] as const
  const start = await holds()
  const careless = await chain.send(who, call(pools[0]!, 'swap', address(owner), address(tokenIn), i128(amount), i128(0n), address(owner)))
  const middle = await holds()

  for (const [i, feed] of feeds.entries())
    await chain.send(admin, call(feed, 'set', i128(guardPrice(BigInt(s.sources[i]!), s.buys)), u64(0n)))
  const nonce = (await chain.read(m.guard, 'next_nonce', address(owner))) as bigint
  const order = intent({
    owner,
    recipient: owner,
    route,
    revision,
    venue: pools[1]!,
    token_in: tokenIn,
    token_out: tokenOut,
    amount_in: amount,
    min_out: 0n,
    nonce,
    expires_ledger: (await chain.ledger()) + 20,
  })
  const decided = await chain.send(who, call(m.guard, 'check_and_record', order))
  const code = Array.isArray(decided.value) && decided.value[0] === 'Refused' ? Number(decided.value[1]) : 0
  const allowed = code === 0 ? await chain.send(who, call(m.guard, 'execute_exact_in', order)) : null
  const end = await holds()

  const unprotected = middle[1] - start[1]
  const checks = {
    'the unprotected trade paid what we worked out': String(unprotected) === s.expected.unprotected,
    'the guard decided what we expected': code === s.expected.code,
    'refused means nothing moved, allowed means it was paid': allowed
      ? middle[0] - end[0] === amount && end[1] > middle[1]
      : middle.join() === end.join(),
  }
  const worth = (Number(unprotected) / Number(s.expected.fair)) * 100
  console.log(`\n${s.title}`)
  console.log(`  ${new Date(s.at * 1000).toISOString()}  ${s.basis}${s.changed ? `: ${s.changed}` : ''}`)
  console.log(`  Sources: $${formatUnits(BigInt(s.sources[0]), 7)} and $${formatUnits(BigInt(s.sources[1]), 7)}`)
  console.log(
    `  No protection: paid ${formatUnits(amount, 7)}, got ${formatUnits(unprotected, 7)}${code === 13 ? '' : `, ${worth.toFixed(1)}% of what the sources call fair`}`,
  )
  console.log(`  With the guard: ${code ? `refused, code ${code}. Nothing moved` : 'allowed and paid'}`)
  for (const [what, ok] of Object.entries(checks)) console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`)
  return {
    ...s,
    pools,
    route,
    revision,
    result: {
      code,
      unprotected: String(unprotected),
      transactions: { careless: careless.hash, decision: decided.hash, guarded: allowed?.hash ?? null },
    },
    checks,
  }
}

const results = []
for (const name of ['february', 'august'] as const) {
  for (const s of scenarios(await load(name))) results.push({ dataset: name, ...(await run(s)) })
}
const failed = results.flatMap(r => Object.values(r.checks)).filter(ok => !ok).length
await mkdir('evidence/incidents', { recursive: true })
await writeFile(
  'evidence/incidents/testnet.json',
  `${JSON.stringify({ network: 'testnet', at: new Date().toISOString(), guard: m.guard, feeds, results }, null, 1)}\n`,
)
console.log(`\n${failed ? `${failed} checks FAILED` : `All ${results.length * 3} checks pass`}. Saved in evidence/incidents/testnet.json`)
process.exitCode = failed ? 1 : 0
