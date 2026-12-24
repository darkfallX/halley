import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk'
import {
  Books,
  type Campaign,
  type Denial,
  type Evidence,
  type Holdings,
  type HorizonAccount,
  NOBODY,
  type Plan,
  ROUTES,
  Signer,
  campaignDigest,
  deny,
  evidenceDigest,
  floorOf,
  holdingsOf,
  planDigest,
  readCampaign,
  review,
  totals,
  write,
} from '@orbit/canary'
import { digest, formatUnits, parseUnits } from '@orbit/domain'
import { ONE_PAYMENT_LAPS, ReadOnlyNetwork, type Watch, observe } from '@orbit/mirror'
import type { Observation } from '@orbit/sdk'

/** Real money. Everything here can be tried, and nothing here can sign or send. */
const RULES = 'config/mainnet/real-money.json'
const WATCH = 'config/mainnet/watch.json'
const BOOKS = '.data/real-money/books.jsonl'
type Options = {
  route?: string | undefined
  account?: string | undefined
  out?: string | undefined
  bundle?: string | undefined
  testnet?: boolean | undefined
  'no-broadcast'?: boolean | undefined
}

export async function realMoney(what: string | undefined, o: Options) {
  if (what === 'rehearse' && o.testnet && o['no-broadcast'])
    throw new Error('choose one: --testnet sends real payments of test money, and --no-broadcast sends nothing')
  if (what === 'rehearse' && o.testnet) return (await import('./practice.ts')).practise(o.out)
  if (what === 'rehearse' && o['no-broadcast']) return rehearse(o)
  if (what === 'rehearse') throw new Error('say that you know nothing will be sent: pnpm orbit mainnet rehearse --no-broadcast')
  if (what === 'status') return status()
  if (what === 'stop') return stop()
  if (what === 'verify') return verify(o.bundle)
  throw new Error(
    'nothing here can send real money. There is: mainnet status, mainnet stop, mainnet rehearse --no-broadcast, mainnet rehearse --testnet, mainnet verify --bundle <file>',
  )
}

const json = async (file: string) => JSON.parse(await readFile(file, 'utf8')) as unknown
const load = async () => ({ ...readCampaign(await json(RULES)), watch: (await json(WATCH)) as Watch })
const usd = (atoms: bigint) => `$${formatUnits(atoms, 7).replace(/0{1,5}$/, '')}`
const list = (reasons: Denial[]) => [...new Set(reasons.map(r => r.why))].map(why => `  - ${why}`).join('\n')

async function status() {
  const { campaign } = await load()
  const books = new Books(BOOKS).read()
  const sum = totals(books.laps, 'mainnet', Date.now())
  console.log(
    `Real money is ${campaign.enabled ? 'switched on in the rules, but this version has no signer for the real network' : 'off'}.`,
  )
  console.log(
    `Laps flown with real money: ${books.laps.filter(l => l.plan.network === 'mainnet').length}. Still open: ${sum.open}. Lost: ${usd(sum.totalLoss)}.`,
  )
  if (books.stopped) console.log(`A stop is in force: ${books.stopped}.`)
}

async function stop() {
  const { stopFile } = new Books(BOOKS)
  await writeFile(stopFile, new Date().toISOString())
  console.log(`Stopped. Nothing is signed or sent while ${stopFile} exists. Delete it yourself when you have looked into it.`)
}

/** What one look at the market says about one lap of one dollar. */
function evidenceFrom(seen: Observation, route: string, amount: bigint, at: number): Evidence {
  const lap = seen.laps.find(l => l.route === route && l.amount === String(amount))
  const safe = lap?.state === 'healthy'
  return {
    at,
    route,
    amount: String(amount),
    safe,
    why: safe ? null : (lap?.why ?? 'the market could not be read'),
    returned: lap?.returned ?? null,
    changed: seen.changedCode,
    problems: seen.problems,
    record: digest('canary/record', JSON.stringify(seen)),
  }
}

/** A first campaign somebody could approve: one lap, one dollar, at most one cent lost. It is a proposal and gives no permission. */
const proposal = (account: string, manifest: string, route: string, now: number, startsFrom: Campaign['startsFrom']): Campaign => ({
  enabled: true,
  id: 'first-real-lap',
  network: 'mainnet',
  kind: 'one lap',
  account,
  destination: account,
  manifest,
  routes: [route],
  startsFrom,
  limits: {
    principal: '10000000',
    openExposure: '10000000',
    dailyTurnover: '10000000',
    dailyLoss: '100000',
    totalLoss: '100000',
    feePerLap: '100000',
    dailyFees: '100000',
    lapLossBps: 100,
    lapsAtOnce: 1,
    laps: 1,
    minutesApart: 0,
    evidenceAgeSeconds: 60,
    secondsToLand: 60,
  },
  startsAt: new Date(now - 60_000).toISOString(),
  expiresAt: new Date(now + 3_600_000).toISOString(),
  topUps: false,
  borrowing: false,
  otherPeoplesMoney: false,
})

async function rehearse(o: Options) {
  const route = o.route ?? 'C01'
  if (!(route in ROUTES)) throw new Error(`there is no route ${route}. There are ${Object.keys(ROUTES).join(' and ')}`)
  const { trust, campaign: shipped, watch } = await load()
  const manifest = digest('canary/manifest', watch)
  const amount = parseUnits('1', 7)
  const network = new ReadOnlyNetwork({ ...watch, amounts: ['1'] })
  const account = o.account ?? NOBODY

  console.log('A rehearsal with real prices from the real Stellar network. Nothing is signed and nothing is sent.\n')
  const began = Date.now()
  const seen = await observe(network, [route], began, ONE_PAYMENT_LAPS)
  const holdings = o.account ? await holdingsNow(network, watch, o.account) : null
  const now = Date.now()
  const evidence = evidenceFrom(seen, route, amount, began)
  const books = new Books(BOOKS).read()
  const campaign = proposal(account, manifest, route, now, { books: books.last, sequence: holdings?.sequence ?? null })
  const issuers = { USDC: watch.assets.USDC.issuer, EURC: watch.assets.EURC.issuer, XLM: null }
  const planFor = (c: Campaign): Plan => ({
    network: 'mainnet',
    campaign: campaignDigest(c),
    route,
    account,
    destination: account,
    issuers,
    amount: String(amount),
    floor: String(floorOf(amount, campaign.limits.lapLossBps)),
    maxFee: campaign.limits.feePerLap,
    sequence: String(BigInt(holdings?.sequence ?? '0') + 1n),
    notAfter: Math.floor(now / 1_000) + campaign.limits.secondsToLand,
    evidence: evidenceDigest(evidence),
  })
  const plan = planFor(campaign)
  const payment = write(plan)
  const differences = review(payment, plan)
  const ask = { trust, grants: [], manifest, evidence, holdings, books, now }
  const asShipped = deny({ ...ask, campaign: shipped, plan: planFor(shipped) })
  const asProposed = deny({ ...ask, campaign, plan })
  const attempts = await tryToCheat(network, watch, payment, plan, campaign)

  const xlm = seen.prices.XLM?.usd ? BigInt(seen.prices.XLM.usd) : null
  const [most, fee] = [amount - BigInt(plan.floor), BigInt(plan.maxFee)]
  const lap = seen.laps[0]
  console.log(`The lap: ${ROUTES[route]!.name}. One payment, USDC > ${ROUTES[route]!.through.join(' > ')} > USDC, all of it or none of it.`)
  console.log(`Seen at ${seen.at}, ledger ${seen.ledgers?.to ?? 'unknown'}, through ${seen.provider ?? 'nobody'}.`)
  for (const stop of lap?.stops ?? [])
    console.log(
      `  ${stop.from} > ${stop.to}: ${formatUnits(BigInt(stop.paid), 7)} in, ${stop.received ? formatUnits(BigInt(stop.received), 7) : 'nothing'} out. ${stop.why ?? 'Fair.'}`,
    )
  console.log(
    evidence.returned
      ? `$1 would come home as ${usd(BigInt(evidence.returned))} at this moment.`
      : `We cannot say what would come home: ${evidence.why}.`,
  )
  console.log(`The most it could lose to the market: ${usd(most)}. Below ${usd(BigInt(plan.floor))} the payment cancels itself.`)
  console.log(
    `The highest fee: ${formatUnits(fee, 7)} XLM${xlm ? ` (about $${(Number(fee * xlm) / 1e21).toFixed(4)})` : ''}, also if it cancels.`,
  )
  console.log('What no limit covers: the company behind USDC can freeze it, and whoever has the key can take it.\n')
  console.log(
    `The unsigned payment ${differences.length ? `does NOT match the plan: ${differences.join('; ')}` : 'was read back and matches the plan exactly'}.`,
  )
  console.log(
    'Stellar has no trial run for this kind of payment. The amounts above are worked out from live offers, and the same code flies for real on the test network: pnpm orbit mainnet rehearse --testnet\n',
  )
  console.log(`May it fly as this version ships? No, for ${new Set(asShipped.map(r => r.why)).size} reasons:\n${list(asShipped)}\n`)
  console.log(`And with rules made for this one lap? Still no:\n${list(asProposed)}\n`)
  console.log('We tried to send it anyway:')
  for (const a of attempts) console.log(`  ${a.stopped ? 'Stopped' : 'NOT STOPPED'}  ${a.attempt}: ${a.answer}`)

  const report = {
    what: 'A rehearsal of one real-money lap. Nothing was signed or sent, and it gives no permission to do so.',
    at: new Date(now).toISOString(),
    signed: false,
    sent: false,
    code: commit(),
    network: { name: 'mainnet', passphrase: watch.passphrase },
    coins: { USDC: { issuer: issuers.USDC, decimals: 7 }, EURC: { issuer: issuers.EURC, decimals: 7 }, XLM: { issuer: null, decimals: 7 } },
    fingerprints: { manifest, campaign: campaignDigest(campaign), plan: planDigest(plan) },
    accountGiven: !!o.account,
    allowed: { steps: ['pathPaymentStrictSend'], contracts: [], receivers: [account], feePaidBy: account },
    route: { id: route, ...ROUTES[route]!, ifItFails: 'Nothing else is tried.' },
    campaign,
    plan,
    unsignedPayment: payment,
    differences,
    worstCase: {
      lostToTheMarket: String(most),
      feeInStroops: String(fee),
      everythingOutAtOnce: String(amount),
      notCovered: ['the issuer freezes the coin', 'the key is stolen'],
    },
    ifSomethingGoesWrong: [
      'No answer: the same bytes are sent again until the deadline, never a new payment.',
      'Too little would come home: Stellar undoes all of it and keeps only the fee.',
      'One unit is unexplained: no more laps until a person lifts the stop.',
    ],
    evidence: { ...evidence, network: seen },
    holdings,
    asShipped,
    asProposed,
    attempts,
  }
  const file = o.out ?? `.data/real-money/rehearsal-${report.at.replaceAll(':', '-')}.json`
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`)
  console.log(`\nThe full report for whoever has to approve it: ${file}`)
  // A rehearsal passes when every way to send was stopped. The market itself may say no on a bad day.
  if (differences.length || !asShipped.length || !asProposed.length || attempts.some(a => !a.stopped)) process.exitCode = 1
}

/** Works everything out again from the file, and asks the real network whether it ever saw the payment. */
async function verify(file?: string) {
  if (!file) throw new Error('give the file with --bundle')
  const r = (await json(file)) as {
    laps?: unknown
    plan?: Plan
    campaign?: Campaign
    unsignedPayment?: string
    fingerprints?: { plan: string; campaign: string }
    evidence?: Evidence & { network: Observation }
  }
  if (r.laps) return (await import('./practice.ts')).checkPractice(file)
  if (!r.plan || !r.campaign || !r.unsignedPayment || !r.evidence || !r.fingerprints) throw new Error('this file is not a rehearsal')
  const { network: seen, ...evidence } = r.evidence
  const checks: [string, boolean][] = [
    ['The payment has no signature and is exactly what the plan says', !review(r.unsignedPayment, r.plan).length],
    [
      'The plan and the rules have the fingerprints in the report',
      planDigest(r.plan) === r.fingerprints.plan &&
        campaignDigest(r.campaign) === r.fingerprints.campaign &&
        r.plan.campaign === r.fingerprints.campaign,
    ],
    [
      'The plan was made from the look at the market in the report',
      evidenceDigest(evidence) === r.plan.evidence && digest('canary/record', JSON.stringify(seen)) === evidence.record,
    ],
  ]
  const { watch } = await load()
  const hash = Buffer.from(TransactionBuilder.fromXDR(r.unsignedPayment, watch.passphrase).hash()).toString('hex')
  const answer = await new ReadOnlyNetwork(watch).get(`${watch.horizon}/transactions/${hash}`).then(
    () => 'found',
    (e: Error) => e.message,
  )
  if (answer !== 'found' && !answer.endsWith('answered 404')) {
    console.error(`We cannot tell whether it was ever sent: ${answer}. Try again later.`)
    process.exitCode = 3
    return
  }
  checks.push(['The real network has never seen this payment', answer !== 'found'])
  for (const [what, ok] of checks) console.log(`${ok ? 'ok    ' : 'WRONG '}  ${what}`)
  if (checks.some(([, ok]) => !ok)) process.exitCode = 1
}

async function holdingsNow(network: ReadOnlyNetwork, watch: Watch, account: string): Promise<Holdings> {
  const asked = Date.now()
  const { json: found, at } = await network.get(`${watch.horizon}/accounts/${encodeURIComponent(account)}`)
  return holdingsOf(found as HorizonAccount, watch.assets.USDC.issuer!, asked, at)
}

/** Every door out of here, tried with the real payment. A new key that owns nothing stands in for a real one. */
async function tryToCheat(network: ReadOnlyNetwork, watch: Watch, payment: string, plan: Plan, campaign: Campaign) {
  const key = Keypair.random()
  const attempt = async (what: string, work: () => unknown) => {
    try {
      await work()
      return { attempt: what, stopped: false, answer: 'it went through' }
    } catch (error) {
      return { attempt: what, stopped: true, answer: (error as Error).message }
    }
  }
  const books = new Books('.data/real-money/attempt.jsonl')
  const own = { approver: Keypair.random().publicKey(), operator: Keypair.random().publicKey() }
  return [
    await attempt('Open a signer for the real network', () => new Signer({ network: 'mainnet', key, trust: own, books })),
    await attempt("Have the test network's signer sign it", () =>
      new Signer({ network: 'testnet', key, trust: own, books }).sign({ bytes: payment, plan, campaign, grants: [], now: Date.now() }),
    ),
    await attempt('Send it through our connection to the real network', () =>
      network.ask(watch.rpc[0]!, 'sendTransaction' as never, { transaction: payment }),
    ),
  ]
}

function commit() {
  try {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
    return { commit: git('rev-parse', 'HEAD'), changedSince: git('status', '--porcelain', '--', 'packages', 'apps', 'config') !== '' }
  } catch {
    return { commit: null, changedSince: null }
  }
}
