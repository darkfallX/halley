import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  Books,
  type Campaign,
  Denied,
  type Evidence,
  type Grant,
  type HorizonAccount,
  type Lap,
  type Plan,
  type Rail,
  ROUTES,
  Signer,
  campaignDigest,
  evidenceDigest,
  floorOf,
  fly,
  grantBytes,
  holdingsOf,
  planDigest,
  recover,
  review,
  totals,
  write,
} from '@orbit/canary'
import { digest, formatUnits, parseUnits } from '@orbit/domain'
import { type Chain, TESTNET, connect } from '@orbit/stellar'
import { Asset, Keypair, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk'

/**
 * The real-money code, flown for real with test money: same rules, same gate, same signer, same books. The dollar is one we
 * issue ourselves, traded on Stellar's test exchange against offers we placed. Every key here is made now and thrown away.
 */
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
const DOLLAR = 10_000_000n
const cents = (atoms: bigint) => formatUnits(atoms, 7)

async function horizon<T>(path: string): Promise<{ json: T; ledger: number; at: number } | null> {
  for (let tries = 1; ; tries++) {
    try {
      const answer = await fetch(TESTNET.horizon + path, { signal: AbortSignal.timeout(20_000) })
      if (answer.status === 404) return null
      if (answer.ok)
        return {
          json: (await answer.json()) as T,
          ledger: Number(answer.headers.get('latest-ledger')),
          at: Date.parse(answer.headers.get('date') ?? ''),
        }
      if (answer.status < 500 && answer.status !== 429) throw Object.assign(new Error(`Horizon answered ${answer.status}`), { final: true })
    } catch (error) {
      if ((error as { final?: boolean }).final) throw error
    }
    if (tries === 6) throw new Error("Stellar's test Horizon does not answer")
    await pause(tries * 1_000)
  }
}

/** The connection to the test network. The one to the real network has no such thing. */
function testRail(chain: Chain, issuer: string): Rail {
  let seen = 0
  return {
    network: 'testnet',
    async holdings(account) {
      for (let tries = 0; ; tries++) {
        const asked = Date.now()
        const found = await horizon<HorizonAccount>(`/accounts/${account}`)
        // Horizon can be a moment behind. An answer from before our own payment would look like missing money.
        if (found && found.ledger >= seen) return holdingsOf(found.json, issuer, asked, found.at)
        if (tries === 30) throw new Error('Horizon is too far behind')
        await pause(1_000)
      }
    },
    send: async bytes => void (await chain.server.sendTransaction(TransactionBuilder.fromXDR(bytes, TESTNET.passphrase))),
    async find(hash) {
      const a = await chain.server.getTransaction(hash)
      const [oldest, newest] = [Number(a.oldestLedgerCloseTime), Number(a.latestLedgerCloseTime)]
      if (a.status === 'NOT_FOUND') return { found: null, oldest, newest }
      seen = Math.max(seen, a.ledger)
      const result = a.resultXdr.result as {
        results?: { tr?: { pathPaymentStrictSendResult?: { success?: { last: { amount: bigint } } } } }[]
      }
      const home = result.results?.[0]?.tr?.pathPaymentStrictSendResult?.success?.last.amount
      return {
        found: {
          ok: a.status === 'SUCCESS',
          ledger: a.ledger,
          feePaid: String(a.resultXdr.feeCharged),
          returned: home === undefined ? null : String(home),
        },
        oldest,
        newest,
      }
    },
  }
}

export async function practise(out?: string) {
  const chain = await connect()
  const [issuer, maker, payer, approver, operator, thief] = Array.from({ length: 6 }, () => Keypair.random()) as [
    Keypair,
    Keypair,
    Keypair,
    Keypair,
    Keypair,
    Keypair,
  ]
  const usdc = new Asset('USDC', issuer.publicKey())
  const xlm = Asset.native()
  const issuers = { USDC: issuer.publicKey(), EURC: issuer.publicKey(), XLM: null }
  const manifest = digest('canary/manifest', issuers)
  const trust = { approver: approver.publicKey(), operator: operator.publicKey() }
  const at = new Date().toISOString()

  console.log('The real-money code, on the test network with test money. This takes two or three minutes.\n')
  await Promise.all([issuer, maker, payer].map(k => chain.fund(k.publicKey())))
  await chain.sendClassic(
    [maker, payer, issuer],
    [
      Operation.changeTrust({ asset: usdc }),
      Operation.changeTrust({ asset: usdc, source: payer.publicKey() }),
      Operation.payment({ asset: usdc, amount: '5000', destination: maker.publicKey(), source: issuer.publicKey() }),
      Operation.payment({ asset: usdc, amount: '5', destination: payer.publicKey(), source: issuer.publicKey() }),
      // Close to the real price on 24 Dec 2026. A dollar out and home loses about a fifth of a cent.
      Operation.createPassiveSellOffer({ selling: xlm, buying: usdc, amount: '2000', price: '0.1204' }),
      Operation.createPassiveSellOffer({ selling: usdc, buying: xlm, amount: '500', price: '8.32' }),
    ],
  )
  console.log(`Ready: an account with 5 test dollars, and a small market. ${payer.publicKey()}\n`)

  const books = new Books(`.data/real-money/practice-${at.replaceAll(':', '-')}/books.jsonl`)
  const signer = new Signer({ network: 'testnet', key: payer, trust, books })
  const rail = testRail(chain, issuer.publicKey())
  const startsFrom = { books: books.read().last, sequence: (await rail.holdings(payer.publicKey())).sequence }

  /** What the exchange would pay right now, one trade after the other. */
  async function look(amount: bigint): Promise<Evidence> {
    const began = Date.now()
    const hop = async (query: Record<string, string>, held: bigint) => {
      const found = await horizon<{ _embedded: { records: { destination_amount: string; path: unknown[] }[] } }>(
        `/paths/strict-send?${new URLSearchParams({ ...query, source_amount: cents(held) })}`,
      )
      const straight = found?.json._embedded.records.find(r => !r.path.length)
      return straight ? parseUnits(straight.destination_amount, 7) : null
    }
    const middle = await hop(
      {
        source_asset_type: 'credit_alphanum4',
        source_asset_code: 'USDC',
        source_asset_issuer: issuer.publicKey(),
        destination_assets: 'native',
      },
      amount,
    )
    const home = middle && (await hop({ source_asset_type: 'native', destination_assets: `USDC:${issuer.publicKey()}` }, middle))
    const e = {
      at: began,
      route: 'C01',
      amount: String(amount),
      safe: !!home && home >= floorOf(amount, 100),
      why: home ? 'too little would come home' : 'nobody is offering this trade',
      returned: home ? String(home) : null,
      changed: [],
      problems: [],
    }
    return { ...e, why: e.safe ? null : e.why, record: digest('canary/record', { middle: String(middle), home: String(home) }) }
  }
  const rules = (id: string, more: Partial<Campaign> = {}, limits: Partial<Campaign['limits']> = {}): Campaign => ({
    enabled: true,
    id,
    network: 'testnet',
    kind: 'one lap',
    account: payer.publicKey(),
    destination: payer.publicKey(),
    manifest,
    routes: ['C01'],
    startsFrom,
    limits: {
      principal: String(DOLLAR),
      openExposure: String(DOLLAR),
      dailyTurnover: String(5n * DOLLAR),
      dailyLoss: '500000',
      totalLoss: '500000',
      feePerLap: '100000',
      dailyFees: '500000',
      lapLossBps: 100,
      lapsAtOnce: 1,
      laps: 2,
      minutesApart: 1,
      evidenceAgeSeconds: 60,
      secondsToLand: 60,
      ...limits,
    },
    startsAt: at,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    topUps: false,
    borrowing: false,
    otherPeoplesMoney: false,
    ...more,
  })
  const yes = (to: Grant['to'], what: string, key: Keypair): Grant => {
    const g = { to, digest: what, by: key.publicKey(), expiresAt: new Date(Date.now() + 1_800_000).toISOString() }
    return { ...g, signature: Buffer.from(key.sign(grantBytes(g))).toString('base64') }
  }
  type Change = { plan?: Partial<Plan>; rail?: Rail; books?: Books; approve?: (p: Plan) => Grant[] }
  const flown: { what: string; plan: Plan }[] = []
  async function attempt(what: string, campaign: Campaign, change: Change = {}): Promise<Lap> {
    const amount = BigInt(change.plan?.amount ?? DOLLAR)
    const evidence = await look(amount)
    const { sequence } = await rail.holdings(payer.publicKey())
    const plan: Plan = {
      network: 'testnet',
      campaign: campaignDigest(campaign),
      route: 'C01',
      account: payer.publicKey(),
      destination: payer.publicKey(),
      issuers,
      amount: String(amount),
      floor: String(floorOf(amount, campaign.limits.lapLossBps)),
      maxFee: campaign.limits.feePerLap,
      sequence: String(BigInt(sequence) + 1n),
      notAfter: Math.floor(Date.now() / 1_000) + 55,
      evidence: evidenceDigest(evidence),
      ...change.plan,
    }
    flown.push({ what, plan })
    return fly({
      rail: change.rail ?? rail,
      signer,
      books: change.books ?? books,
      campaign,
      trust,
      grants: change.approve?.(plan) ?? [yes('campaign', campaignDigest(campaign), approver), yes('lap', planDigest(plan), operator)],
      manifest,
      evidence,
      plan,
    })
  }

  const steps: { what: string; passed: boolean; result: string; hash: string | null; ledger: number | null }[] = []
  const note = (what: string, passed: boolean, result: string, lap?: Lap) => {
    steps.push({ what, passed, result, hash: lap?.hash ?? null, ledger: lap?.ledger ?? null })
    console.log(`${passed ? 'ok    ' : 'FAILED'}  ${what}\n        ${result}${lap?.hash ? `\n        ${lap.hash}` : ''}`)
  }
  /** The money must not move and no payment may be written down. */
  async function mustRefuse(what: string, rule: string, campaign: Campaign, change: Change = {}) {
    const [laps, held] = [books.read().laps.length, await rail.holdings(payer.publicKey())]
    const error = await attempt(what, campaign, change).then(
      () => null,
      (e: Error) => e,
    )
    const after = await rail.holdings(payer.publicKey())
    const no = error instanceof Denied ? error.reasons : []
    note(
      what,
      no.some(r => r.rule === rule) && books.read().laps.length === laps && after.usdc === held.usdc && after.sequence === held.sequence,
      error ? `Refused: ${error.message}` : 'It flew',
    )
  }

  const first = rules('first-lap')
  await mustRefuse('Switched off', 'switch', { ...first, enabled: false })
  await mustRefuse('A limit of zero', 'amount', rules('zero', {}, { principal: '0' }))
  await mustRefuse('Out of date', 'dates', rules('old', { expiresAt: at }))
  await mustRefuse('Two dollars, when one was approved', 'amount', first, {
    plan: { amount: String(2n * DOLLAR), floor: String(2n * DOLLAR - 200_000n) },
  })
  await mustRefuse('Paid to somebody else', 'receiver', first, { plan: { destination: thief.publicKey() } })
  await mustRefuse('Approved by a stranger', 'approval', first, {
    approve: p => [yes('campaign', p.campaign, thief), yes('lap', planDigest(p), thief)],
  })
  await mustRefuse('Rules for the real network', 'network', { ...first, network: 'mainnet' }, { plan: { network: 'mainnet' } })

  const one = await attempt('One approved lap', first)
  note(
    'One approved lap',
    one.state === 'reconciled',
    `${one.state}: 1 test dollar out, ${one.returned === null ? 'unknown' : cents(one.returned)} home, fee ${one.feePaid} stroops`,
    one,
  )
  await mustRefuse('The same approval, used again', 'laps', first)
  await mustRefuse('Repeating laps with no wait between them', 'laps', rules('repeat', { kind: 'repeating' }))

  // Our program dies just after sending. A new one finds the lap in the books and follows it home.
  await pause(Math.max(0, one.at + 62_000 - Date.now()))
  let sent = 0
  const dying: Rail = {
    ...rail,
    send: async bytes => (sent++, rail.send(bytes)),
    find: async hash => (sent ? Promise.reject(new Error('the program was killed')) : rail.find(hash)),
  }
  const died = await attempt('A crash just after sending', rules('repeat', { kind: 'repeating' }), { rail: dying }).then(
    () => 'it did not crash',
    (e: Error) => e.message,
  )
  const left = books.read().laps.at(-1)!.state
  const [back] = await recover({ rail, books })
  note(
    'A crash just after sending',
    died === 'the program was killed' && left === 'submitted' && back?.state === 'reconciled',
    `Left as "${left}", then followed home: ${back?.state}, ${back?.returned ? cents(back.returned) : 'unknown'} home`,
    back,
  )

  // The market falls between our last look and the payment. Stellar undoes the payment, and only the fee is gone.
  const before = await rail.holdings(payer.publicKey())
  const offers = await horizon<{ _embedded: { records: { id: string; selling: { asset_type: string } }[] } }>(
    `/accounts/${maker.publicKey()}/offers`,
  )
  const buying = offers!.json._embedded.records.find(o => o.selling.asset_type !== 'native')!
  let fallen = false
  const falling: Rail = {
    ...rail,
    async send(bytes) {
      if (!fallen)
        await chain.sendClassic(
          [maker],
          [Operation.manageSellOffer({ selling: usdc, buying: xlm, amount: '500', price: '9', offerId: buying.id })],
        )
      fallen = true
      return rail.send(bytes)
    },
  }
  const fell = await attempt('The market falls 8% after the last check', rules('falling'), { rail: falling })
  const after = await rail.holdings(payer.publicKey())
  note(
    'The market falls 8% after the last check',
    fell.state === 'failed' && after.usdc === before.usdc,
    `${fell.state}: Stellar undid it, no dollar lost, fee ${fell.feePaid} stroops`,
    fell,
  )
  await mustRefuse('Another lap in that fallen market', 'market', rules('after-the-fall'))

  await writeFile(books.stopFile, 'practice')
  await mustRefuse('Stopped by hand', 'stopped', rules('stopped'))

  // Somebody loses or deletes the books, and with them the memory that this approval was used.
  const blank = new Books(join(dirname(books.file), 'blank', 'books.jsonl'))
  await mustRefuse('A used approval, after the books were deleted', 'books', first, { books: blank })

  const sum = totals(books.read().laps, 'testnet', Date.now())
  const start = 5n * DOLLAR
  const explained = start - BigInt((await rail.holdings(payer.publicKey())).usdc) === sum.totalLoss
  note(
    'The books and the account agree',
    explained && books.read().stopped !== null,
    `Lost to the market ${cents(sum.totalLoss)} test dollars, fees ${sum.dayFees} stroops`,
  )

  const passed = steps.every(s => s.passed)
  const laps = books.read().laps.map(l => ({
    what: flown.find(f => planDigest(f.plan) === l.id)?.what,
    id: l.id,
    state: l.state,
    plan: l.plan,
    hash: l.hash,
    ledger: l.ledger,
    feePaid: String(l.feePaid),
    returned: l.returned === null ? null : String(l.returned),
  }))
  const file = out ?? `.data/real-money/practice-${at.replaceAll(':', '-')}.json`
  await mkdir(dirname(file), { recursive: true })
  await writeFile(
    file,
    `${JSON.stringify({ what: "The real-money code flown on Stellar's test network. Test money only: our own test dollar, traded against our own offers.", at, network: 'testnet', passed, steps, laps }, null, 2)}\n`,
  )
  console.log(`\n${steps.filter(s => s.passed).length} of ${steps.length} went as they should. Saved in ${file}`)
  if (!passed) process.exitCode = 1
}

/** Trusts nothing in the file except what to look for. Every answer comes from Stellar's own record. */
export async function checkPractice(file?: string) {
  if (!file) throw new Error('give the file with --bundle')
  const { laps } = JSON.parse(await readFile(file, 'utf8')) as {
    laps: { what: string; id: string; state: string; plan: Plan; hash: string; ledger: number; feePaid: string; returned: string | null }[]
  }
  if (!laps?.length) throw new Error('there are no laps in this file')
  let wrong = 0
  for (const lap of laps) {
    const found = await horizon<{ successful: boolean; ledger: number; fee_charged: string; envelope_xdr: string }>(
      `/transactions/${lap.hash}`,
    )
    const problems: string[] = []
    if (!found) problems.push('Stellar does not know it. The test network may have been wiped since')
    else {
      const { successful, ledger, fee_charged, envelope_xdr } = found.json
      if (planDigest(lap.plan) !== lap.id) problems.push('the plan is not the one that was approved')
      if (!(lap.plan.route in ROUTES)) problems.push('unknown route')
      // The signature is taken off, and what is left must be exactly what the plan says.
      const tx = TransactionBuilder.fromXDR(envelope_xdr, TESTNET.passphrase)
      if (Buffer.from(tx.hash()).toString('hex') !== lap.hash) problems.push('the record is of another payment')
      if (tx.signatures.length !== 1) problems.push(`it has ${tx.signatures.length} signatures`)
      if (!(tx instanceof Transaction)) problems.push('it is wrapped inside another payment')
      else
        problems.push(
          ...review(write(lap.plan), lap.plan),
          ...(Buffer.from(TransactionBuilder.fromXDR(write(lap.plan), TESTNET.passphrase).hash()).equals(Buffer.from(tx.hash()))
            ? []
            : ['the payment does not match its plan']),
        )
      if (successful !== (lap.state === 'reconciled') || ledger !== lap.ledger || fee_charged !== lap.feePaid)
        problems.push('the outcome, ledger or fee is different')
      const effects = await horizon<{ _embedded: { records: { type: string; account: string; amount: string; asset_code?: string }[] } }>(
        `/transactions/${lap.hash}/effects?limit=100`,
      )
      const sum = (type: string) =>
        effects!.json._embedded.records
          .filter(e => e.type === type && e.account === lap.plan.account && e.asset_code === 'USDC')
          .reduce((all, e) => all + parseUnits(e.amount, 7), 0n)
      if (successful && (sum('account_debited') !== BigInt(lap.plan.amount) || String(sum('account_credited')) !== lap.returned))
        problems.push('the amounts are different')
    }
    if (problems.length) wrong++
    console.log(
      `${problems.length ? 'WRONG ' : 'ok    '}  ${lap.what}: ${lap.state}, ${lap.returned ? `${formatUnits(BigInt(lap.returned), 7)} home` : 'nothing moved'}${problems.length ? `. ${problems.join('; ')}` : ''}`,
    )
  }
  console.log(wrong ? `\n${wrong} of ${laps.length} do not match Stellar's record.` : `\nAll ${laps.length} match Stellar's own record.`)
  if (wrong) process.exitCode = 1
}
