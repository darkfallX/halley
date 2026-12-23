import { randomUUID } from 'node:crypto'
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk'
import type { Store } from '@orbit/db'
import { BPS, formatUnits, lapResult, mulDivCeil } from '@orbit/domain'
import { type Chain, TESTNET, call, address, i128, intent, symbol as symbolOf, u64 } from '@orbit/stellar'
import type { Manifest } from './manifest.ts'

export type { Manifest } from './manifest.ts'

type Leg = { name: string; route: string; venue: string; tokenIn: string; tokenOut: string }
export type LegResult = { name: string; hash: string; ledger: number; paid: string; received: string; floor: string; networkFee: string }
export type LapReport = {
  runId: string
  owner: string
  state: string
  legs: LegResult[]
  refusal: { hash: string; ledger: number; code: number; amount: string; networkFee: string } | null
  accounting: { deployed: string; returned: string; principalDelta: string; returnBps: string; leftOver: string; networkFees: string }
}

const FRESH_FOR_SECONDS = 25

/** A new test account holding exactly one lap's worth of the lab's test dollar. */
export async function openJudge(chain: Chain, m: Manifest, sponsor: Keypair, atoms: bigint) {
  const judge = Keypair.random()
  await chain.fund(judge.publicKey())
  const [usd, eur] = [new Asset('ODUSD', m.issuer), new Asset('ODEUR', m.issuer)]
  await chain.sendClassic(
    [judge, sponsor],
    [
      Operation.changeTrust({ asset: usd }),
      Operation.changeTrust({ asset: eur }),
      Operation.payment({ source: sponsor.publicKey(), destination: judge.publicKey(), asset: usd, amount: formatUnits(atoms, 7) }),
    ],
  )
  return judge
}

/** The lab feeds are ours, so something has to keep them fresh. This does not make them independent. */
export async function refreshFeeds(chain: Chain, m: Manifest, keepers: Keypair[]) {
  await Promise.all(m.feeds.map((feed, i) => chain.send(keepers[i]!, call(feed, 'set', i128(10_000_000n), u64(0n)))))
  return Date.now()
}

/** R01: out through one pool, home through another, then one trade that must be refused. */
export async function runLap(o: {
  chain: Chain
  store: Store
  manifest: Manifest
  judge: Keypair
  keepers: Keypair[]
  atoms: bigint
  key?: string
  log?: (line: string) => void
}): Promise<LapReport> {
  const { chain, store, manifest: m, judge } = o
  const owner = judge.publicKey()
  const log = o.log ?? (() => {})
  const legs: Leg[] = [
    { name: 'out', route: 'OUT', venue: m.pools.A, tokenIn: m.assets.ODUSD, tokenOut: m.assets.ODEUR },
    { name: 'home', route: 'HOME', venue: m.pools.C, tokenIn: m.assets.ODEUR, tokenOut: m.assets.ODUSD },
  ]
  const { id, created } = await store.createRun(randomUUID(), {
    network: TESTNET.name,
    actor: owner,
    idempotencyKey: o.key ?? randomUUID(),
    route: 'R01',
    params: { atoms: o.atoms.toString() },
    steps: [...legs.map(l => l.name), 'refusal'],
  })
  if (!created) throw new Error(`this lap already exists as ${id}`)

  await store.moveRun(id, 'VALIDATING')
  const start = await chain.balance(m.assets.ODUSD, owner)
  if (start < o.atoms) {
    await store.moveRun(id, 'BLOCKED', { reason: 'INSUFFICIENT_BALANCE' })
    throw new Error('the account does not hold enough to start')
  }
  for (const state of ['PLANNED', 'READY', 'RUNNING'] as const) await store.moveRun(id, state)

  const results: LegResult[] = []
  let refusal: LapReport['refusal'] = null
  let holding = o.atoms
  let problem: unknown
  let freshAt = await refreshFeeds(chain, m, o.keepers)
  try {
    for (const [seq, leg] of legs.entries()) {
      if (Date.now() - freshAt > FRESH_FOR_SECONDS * 1000) freshAt = await refreshFeeds(chain, m, o.keepers)
      const before = await holdings(chain, m, owner)
      await store.moveStep(id, seq, 'OBSERVED', before)
      const quote = (await chain.read(leg.venue, 'quote', address(leg.tokenIn), i128(holding))) as bigint
      await store.moveStep(id, seq, 'QUOTED', { quote: quote.toString() })
      const order = await buildIntent(chain, m, owner, leg, holding, mulDivCeil(quote, BPS - 50n, BPS))
      const draft = await chain.simulate(owner, call(m.guard, 'execute_exact_in', order))
      await store.moveStep(id, seq, 'SIMULATED')
      const checks = (await chain.read(m.guard, 'preview', order)) as { floor_out: bigint }
      await store.moveStep(id, seq, 'POLICY_CHECKED', { floor: checks.floor_out.toString() })

      const settled = await transact(o, id, seq, draft)
      const receipt = settled.value as { debit: bigint; credit: bigint }
      const after = await holdings(chain, m, owner)
      const [paid, received] = leg.name === 'out' ? [before.ODUSD - after.ODUSD, after.ODEUR - before.ODEUR] : [before.ODEUR - after.ODEUR, after.ODUSD - before.ODUSD]
      if (paid !== receipt.debit || received !== receipt.credit || paid !== holding) throw new Error(`balances after "${leg.name}" do not match its receipt`)
      await store.moveStep(id, seq, 'RECONCILED', { paid: paid.toString(), received: received.toString() })
      results.push({ name: leg.name, hash: settled.hash, ledger: settled.ledger, paid: paid.toString(), received: received.toString(), floor: checks.floor_out.toString(), networkFee: settled.feePaid.toString() })
      log(`${leg.name}: paid ${formatUnits(paid, 7)}, received ${formatUnits(received, 7)} in ledger ${settled.ledger}`)
      holding = received
    }

    // Ten thousand through the shallow pool must be refused on the public record.
    const [seq, amount] = [legs.length, 100_000_000_000n]
    if (Date.now() - freshAt > FRESH_FOR_SECONDS * 1000) freshAt = await refreshFeeds(chain, m, o.keepers)
    const before = await holdings(chain, m, owner)
    await store.moveStep(id, seq, 'OBSERVED', before)
    const quote = (await chain.read(m.pools.A, 'quote', address(m.assets.ODUSD), i128(amount))) as bigint
    await store.moveStep(id, seq, 'QUOTED', { quote: quote.toString() })
    const order = await buildIntent(chain, m, owner, legs[0]!, amount, 0n)
    const draft = await chain.simulate(owner, call(m.guard, 'check_and_record', order))
    await store.moveStep(id, seq, 'SIMULATED')
    await store.moveStep(id, seq, 'POLICY_CHECKED', { expected: 'refusal' })
    const settled = await transact(o, id, seq, draft)
    const [answer, code] = settled.value as [string, number]
    const after = await holdings(chain, m, owner)
    if (answer !== 'Refused' || after.ODUSD !== before.ODUSD || after.ODEUR !== before.ODEUR) throw new Error('the refusal did not behave as expected')
    await store.moveStep(id, seq, 'RECONCILED', { refusedWith: code })
    refusal = { hash: settled.hash, ledger: settled.ledger, code, amount: amount.toString(), networkFee: settled.feePaid.toString() }
    log(`refused: ${formatUnits(amount, 7)} through the shallow pool, code ${code}, nothing moved`)
  } catch (error) {
    problem = error
  }

  await store.moveRun(id, 'RECONCILING')
  const end = await holdings(chain, m, owner)
  const returned = end.ODUSD - (start - o.atoms)
  const state = !problem && end.ODEUR === 0n ? 'COMPLETED' : results.length ? 'PARTIAL' : 'FAILED'
  await store.moveRun(id, state, problem ? { reason: String(problem).slice(0, 300) } : {})
  if (problem) throw problem
  const { principalDelta, returnBps } = lapResult(o.atoms, returned)
  return {
    runId: id,
    owner,
    state,
    legs: results,
    refusal,
    accounting: {
      deployed: o.atoms.toString(),
      returned: returned.toString(),
      principalDelta: principalDelta.toString(),
      returnBps: returnBps.toString(),
      leftOver: end.ODEUR.toString(),
      networkFees: [...results, ...(refusal ? [refusal] : [])].reduce((sum, t) => sum + BigInt(t.networkFee), 0n).toString(),
    },
  }
}

/** Finishes what a crashed worker left behind by asking the network. It never sends anything. */
export async function reconcileOpen(store: Store, chain: Chain) {
  const found = []
  for (const a of await store.openAttempts()) {
    const outcome = await chain.settle(a.tx_hash, Number(a.valid_until))
    await store.settleAttempt(a.run_id, a.seq, a.tx_hash, outcome.status, 'ledger' in outcome ? outcome.ledger : undefined)
    if ((await store.runState(a.run_id)) === 'RUNNING') {
      // The lap stopped part way, so its account may still hold something that needs a decision.
      await store.moveRun(a.run_id, 'RECONCILING')
      await store.moveRun(a.run_id, 'RECOVERY_REQUIRED', { reason: 'the worker stopped during this lap' })
    }
    found.push({ run: a.run_id, step: a.seq, hash: a.tx_hash, outcome: outcome.status })
  }
  return found
}

async function transact(o: { chain: Chain; store: Store; judge: Keypair }, id: string, seq: number, draft: Parameters<Chain['sign']>[0]) {
  const { chain, store, judge } = o
  const generation = await store.lease(judge.publicKey(), id, 120)
  if (generation === null) throw new Error('another worker is using this account')
  await store.moveStep(id, seq, 'RESERVED')
  const signed = chain.sign(draft, judge)
  await store.moveStep(id, seq, 'AUTHORIZED')
  await store.recordAttempt(id, seq, { network: TESTNET.name, hash: signed.hash, source: judge.publicKey(), generation, validUntil: signed.validUntil })
  let outcome
  try {
    outcome = await chain.submit(signed)
  } catch (error) {
    await store.moveStep(id, seq, 'UNKNOWN_SUBMISSION', { reason: String(error).slice(0, 300) })
    throw error
  }
  await store.settleAttempt(id, seq, signed.hash, outcome.status, 'ledger' in outcome ? outcome.ledger : undefined)
  if (outcome.status !== 'success') throw new Error(`transaction ${signed.hash} ended as ${outcome.status}`)
  return outcome
}

async function buildIntent(chain: Chain, m: Manifest, owner: string, leg: Leg, amount: bigint, minOut: bigint) {
  const [nonce, ledger, active] = await Promise.all([
    chain.read(m.guard, 'next_nonce', address(owner)) as Promise<bigint>,
    chain.ledger(),
    chain.read(m.policy, 'active_policy', symbolOf(leg.route)) as Promise<[number, unknown]>,
  ])
  return intent({ owner, recipient: owner, route: leg.route, revision: active[0], venue: leg.venue, token_in: leg.tokenIn, token_out: leg.tokenOut, amount_in: amount, min_out: minOut, nonce, expires_ledger: ledger + 20 })
}

async function holdings(chain: Chain, m: Manifest, owner: string) {
  const [ODUSD, ODEUR] = await Promise.all([chain.balance(m.assets.ODUSD, owner), chain.balance(m.assets.ODEUR, owner)])
  return { ODUSD, ODEUR, toJSON: () => ({ ODUSD: ODUSD.toString(), ODEUR: ODEUR.toString() }) }
}
