import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Account, Asset, Keypair, Memo, Operation, TransactionBuilder } from '@stellar/stellar-sdk'
import { afterAll, beforeEach, expect, it } from 'vitest'
import {
  evidenceDigest,
  Books,
  type Campaign,
  Denied,
  type Evidence,
  type Found,
  type Grant,
  type Holdings,
  type Limits,
  type Network,
  PASSPHRASE,
  type Plan,
  type Rail,
  Signer,
  campaignDigest,
  deny,
  floorOf,
  fly,
  follow,
  grantBytes,
  planDigest,
  readCampaign,
  recover,
  review,
  totals,
  write,
} from '../src/index.ts'

const [account, approver, operator, thief] = [Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random()]
const issuers = { USDC: Keypair.random().publicKey(), EURC: Keypair.random().publicKey(), XLM: null }
const manifest = 'aa'.repeat(32)
const START = Date.parse('2026-12-24T18:00:00Z')
const trust = { approver: approver.publicKey(), operator: operator.publicKey() }
const DOLLAR = 10_000_000n

const limits: Limits = {
  principal: '10000000',
  openExposure: '10000000',
  dailyTurnover: '30000000',
  dailyLoss: '900000',
  totalLoss: '1200000',
  feePerLap: '1000',
  dailyFees: '3000',
  lapLossBps: 300,
  lapsAtOnce: 1,
  laps: 5,
  minutesApart: 10,
  evidenceAgeSeconds: 30,
  secondsToLand: 60,
}
const rules = (more: Partial<Campaign> = {}, tighter: Partial<Limits> = {}): Campaign => ({
  enabled: true,
  id: 'test-one',
  network: 'testnet',
  kind: 'one lap',
  account: account.publicKey(),
  destination: account.publicKey(),
  manifest,
  routes: ['C01'],
  startsFrom: { books: 'new', sequence: '100' },
  limits: { ...limits, ...tighter },
  startsAt: '2026-12-24T00:00:00Z',
  expiresAt: '2026-12-26T00:00:00Z',
  topUps: false,
  borrowing: false,
  otherPeoplesMoney: false,
  ...more,
})
const yes = (to: Grant['to'], what: string, key: Keypair, expiresAt = '2026-12-26T00:00:00Z'): Grant => {
  const g = { to, digest: what, by: key.publicKey(), expiresAt }
  return { ...g, signature: Buffer.from(key.sign(grantBytes(g))).toString('base64') }
}

let books: Books
let now: number
let net: {
  usdc: bigint
  xlm: bigint
  sequence: bigint
  market: bigint
  sent: string[]
  landed: Map<string, Found>
  closed: number
  oldest: number
  onSend: () => void
  lie: Partial<Holdings>
}
const shelf = mkdtempSync(join(tmpdir(), 'halley-canary-'))
afterAll(() => rmSync(shelf, { recursive: true, force: true }))
let shelved = 0
/** Every test gets books of its own, in one folder that is gone when all of them have run. */
function emptyBooks() {
  const folder = join(shelf, String(++shelved))
  mkdirSync(folder)
  return new Books(join(folder, 'books.jsonl'))
}
beforeEach(() => {
  books = emptyBooks()
  now = START
  net = {
    usdc: 5n * DOLLAR,
    xlm: 20n * DOLLAR,
    sequence: 100n,
    market: 9_960_000n,
    sent: [],
    landed: new Map(),
    closed: 0,
    oldest: START / 1_000 - 86_400,
    onSend: () => {},
    lie: {},
  }
})

/** Behaves like Stellar: runs a payment once, and only in time, in order, and if enough comes home. */
const rail = (network: Network = 'testnet'): Rail => ({
  network,
  holdings: async who => ({
    at: now,
    theirClock: now,
    account: who,
    usdc: String(net.usdc),
    spendableXlm: String(net.xlm),
    sequence: String(net.sequence),
    frozen: false,
    othersCanSign: false,
    ...net.lie,
  }),
  async send(bytes) {
    net.sent.push(bytes)
    net.onSend()
    const tx = TransactionBuilder.fromXDR(bytes, PASSPHRASE[network])
    const hash = Buffer.from(tx.hash()).toString('hex')
    if (
      !('sequence' in tx) ||
      net.landed.has(hash) ||
      BigInt(tx.sequence) !== net.sequence + 1n ||
      now / 1_000 > Number(tx.timeBounds!.maxTime)
    )
      return
    const step = tx.operations[0] as Operation.PathPaymentStrictSend
    const [amount, least] = [step.sendAmount, step.destMin].map(t => BigInt(t.replace('.', '')))
    net.sequence++
    net.xlm -= 100n
    const ok = net.market >= least!
    if (ok) net.usdc += net.market - amount!
    net.landed.set(hash, { ok, ledger: 7, feePaid: '100', returned: ok ? String(net.market) : null })
  },
  find: async hash => ({ found: net.landed.get(hash) ?? null, oldest: net.oldest, newest: Math.max(net.closed, now / 1_000) }),
})
const wait = async (ms: number) => (now += ms)

const saw = (more: Partial<Evidence> = {}): Evidence => {
  return {
    at: now,
    route: 'C01',
    amount: String(DOLLAR),
    safe: true,
    why: null,
    returned: '9960000',
    changed: [],
    problems: [],
    record: 'dd'.repeat(32),
    ...more,
  }
}
const planFor = (campaign: Campaign, evidence: Evidence, more: Partial<Plan> = {}): Plan => ({
  network: campaign.network,
  campaign: campaignDigest(campaign),
  route: 'C01',
  account: account.publicKey(),
  destination: account.publicKey(),
  issuers,
  amount: String(DOLLAR),
  floor: String(floorOf(DOLLAR, 300)),
  maxFee: '1000',
  sequence: String(net.sequence + 1n),
  notAfter: Math.floor(now / 1_000) + 60,
  evidence: evidenceDigest(evidence),
  ...more,
})
function flight(
  campaign = rules(),
  o: { plan?: Partial<Plan>; evidence?: Partial<Evidence>; grants?: (p: Plan) => Grant[]; key?: Keypair } = {},
) {
  const evidence = saw(o.evidence)
  const plan = planFor(campaign, evidence, o.plan)
  const grants = o.grants?.(plan) ?? [yes('campaign', campaignDigest(campaign), approver), yes('lap', planDigest(plan), operator)]
  return {
    rail: rail(),
    signer: new Signer({ network: 'testnet', key: o.key ?? account, trust, books }),
    books,
    campaign,
    trust,
    grants,
    manifest,
    evidence,
    plan,
    clock: () => now,
    wait,
  }
}
/** Which rules said no. Nothing may have been signed, sent or set aside. */
async function refused(f: ReturnType<typeof flight>) {
  const before = books.read().laps.length
  const error = await fly(f).then(
    () => null,
    (e: Error) => e,
  )
  expect(error).toBeInstanceOf(Denied)
  expect(net.sent).toEqual([])
  expect(books.read().laps.length).toBe(before)
  return [...new Set((error as Denied).reasons.map(r => r.rule))]
}

/** Every program file we wrote, without the tests. */
async function ourCode() {
  const files: { path: string; text: string }[] = []
  for (const place of ['packages', 'apps'])
    for (const name of await readdir(place))
      for (const folder of ['src', 'check'])
        for (const file of await readdir(`${place}/${name}/${folder}`, { recursive: true }).catch(() => [] as string[])) {
          const path = `${place}/${name}/${folder}/${file.replaceAll('\\', '/')}`
          if (/\.tsx?$/.test(path)) files.push({ path, text: await readFile(path, 'utf8') })
        }
  return files
}

// --- What we ship ---

it('ships switched off: no owner, no account, no route, and every limit at zero', async () => {
  const { trust: people, campaign } = readCampaign(JSON.parse(await readFile('config/mainnet/real-money.json', 'utf8')))
  expect(people).toEqual({ approver: null, operator: null })
  expect(campaign).toMatchObject({
    enabled: false,
    network: 'mainnet',
    account: null,
    destination: null,
    manifest: null,
    routes: [],
    startsAt: null,
    expiresAt: null,
  })
  expect(Object.values(campaign.limits).map(Number)).toEqual(Array(13).fill(0))
  const evidence = saw()
  const no = deny({
    campaign,
    trust: people,
    grants: [],
    manifest,
    plan: planFor(campaign, evidence),
    evidence,
    holdings: await rail().holdings(account.publicKey()),
    books: books.read(),
    now,
  })
  expect([...new Set(no.map(r => r.rule))].sort()).toEqual([
    'account',
    'amount',
    'approval',
    'at once',
    'books',
    'campaign',
    'dates',
    'deadline',
    'evidence',
    'exposure',
    'fee',
    'floor',
    'loss',
    'manifest',
    'people',
    'receiver',
    'route',
    'switch',
    'turnover',
  ])
})

it('stays off when only the switch is turned on', async () => {
  const { trust: people, campaign: off } = readCampaign(JSON.parse(await readFile('config/mainnet/real-money.json', 'utf8')))
  const campaign = { ...off, enabled: true }
  const evidence = saw()
  const no = deny({
    campaign,
    trust: people,
    grants: [],
    manifest,
    plan: planFor(campaign, evidence),
    evidence,
    holdings: null,
    books: books.read(),
    now,
  })
  expect(no.length).toBeGreaterThan(15)
})

it('has no signer for the real network, even with a full set of real approvals', () => {
  expect(() => new Signer({ network: 'mainnet', key: account, trust, books })).toThrow('cannot sign for the real network')
  const campaign = rules({ network: 'mainnet' })
  const f = flight(campaign)
  // The test network's signer will not do it either, and neither will the engine.
  books.write(now, () => ({ type: 'lap', lap: planDigest(f.plan), plan: f.plan, kind: 'one lap' }))
  expect(() => f.signer.sign({ bytes: write(f.plan), plan: f.plan, campaign, grants: f.grants, now })).toThrow('this signer is for testnet')
})

it('will not mix networks: plan, signer and connection must agree', async () => {
  expect(await refused(flight(rules({ network: 'mainnet' })))).toEqual(['network'])
  expect(await refused({ ...flight(), rail: rail('mainnet') })).toEqual(['network'])
  expect(await refused(flight(rules(), { plan: { network: 'mainnet' } }))).toEqual(['network'])
})

it('will not use rules for one network on a plan for another', async () => {
  const campaign = rules({ network: 'mainnet' })
  const evidence = saw()
  const plan = planFor(campaign, evidence, { network: 'testnet' })
  const grants = [yes('campaign', campaignDigest(campaign), approver), yes('lap', planDigest(plan), operator)]
  const no = deny({
    campaign,
    trust,
    grants,
    manifest,
    plan,
    evidence,
    holdings: await rail().holdings(account.publicKey()),
    books: books.read(),
    now,
  })
  expect(no.map(r => r.rule)).toEqual(['network'])
})

it('is a sealed package: no network, no key store, and nothing but the command line uses it', async () => {
  const text = (await Promise.all((await readdir('packages/canary/src')).map(f => readFile(`packages/canary/src/${f}`, 'utf8')))).join('\n')
  expect([...new Set([...text.matchAll(/from '([^.'][^']*)'/g)].map(m => m[1]))].sort()).toEqual([
    '@orbit/domain',
    '@stellar/stellar-sdk',
    'node:fs',
    'node:path',
  ])
  expect(text).not.toMatch(/fetch\(|https?:|import\(|require\(|process\.env|fromSecret|Keypair\.random|rpc\./)
  const users = (await ourCode()).filter(f => f.text.includes('@orbit/canary')).map(f => f.path.split('/', 2).join('/'))
  expect([...new Set(users)]).toEqual(['apps/cli'])
})

it('no file in this project can both name the real network and send', async () => {
  const [names, sends]: [string[], string[]] = [[], []]
  for (const { path, text } of await ourCode()) {
    if (/Networks\.PUBLIC|Public Global Stellar|config\/mainnet|horizon\.stellar\.org|real-money\.json/.test(text)) names.push(path)
    if (/\.(sendTransaction|submitTransaction|submitAsyncTransaction)\(/.test(text)) sends.push(path)
  }
  // A new file on either list is a decision somebody has to make on purpose, here.
  expect(sends.sort()).toEqual([
    'apps/cli/src/crash-drill.ts',
    'apps/cli/src/practice.ts',
    'packages/lab/src/doomed-worker.ts',
    'packages/stellar/src/index.ts',
  ])
  expect(names).toContain('packages/canary/src/campaign.ts')
  expect(names.filter(n => sends.includes(n))).toEqual([])
  // The commands about real money load no keys and nothing that sends, except for the practice flight on the test network.
  const text = await readFile('apps/cli/src/mainnet.ts', 'utf8')
  expect(text).not.toMatch(/@orbit\/(keys|stellar|setup|routes|journeys|lab)'/)
  expect([...text.matchAll(/import\('([^']+)'\)/g)].map(m => m[1])).toEqual(['./practice.ts', './practice.ts'])
})

it('refuses a file with a missing, unknown or strange value', async () => {
  const good = JSON.parse(await readFile('config/mainnet/real-money.json', 'utf8'))
  const bad = (change: (f: any) => void) => {
    const file = structuredClone(good)
    change(file)
    return () => readCampaign(file)
  }
  expect(bad(f => delete f.campaign.expiresAt)).toThrow('expiresAt')
  expect(bad(f => (f.campaign.maxLoss = '1'))).toThrow('maxLoss')
  expect(bad(f => (f.campaign.limits.principal = 1))).toThrow('principal')
  for (const text of ['-1', '1.5', '1e9', ''])
    expect(bad(f => (f.campaign.limits.principal = text))).toThrow('not a whole base-unit amount')
  expect(bad(f => (f.campaign.limits.laps = 1.5))).toThrow('laps')
  expect(bad(f => (f.campaign.topUps = true))).toThrow('can only be false')
  expect(bad(f => (f.campaign.borrowing = true))).toThrow('can only be false')
  expect(bad(f => (f.campaign.expiresAt = 'tomorrow'))).toThrow('UTC time')
  expect(bad(f => (f.trust.approver = 'me'))).toThrow('Stellar address')
})

// --- One approved lap ---

it('flies one approved lap home and accounts for every coin', async () => {
  const states: string[] = []
  net.onSend = () => states.push(books.read().laps[0]!.state)
  const lap = await fly(flight())
  expect(lap).toMatchObject({ state: 'reconciled', returned: 9_960_000n, feePaid: 100n, ledger: 7 })
  expect(states).toEqual(['submitted']) // it was in the books before it was sent
  expect(totals(books.read().laps, 'testnet', now)).toEqual({
    open: 0,
    exposure: 0n,
    dayTurnover: DOLLAR,
    dayLoss: 40_000n,
    totalLoss: 40_000n,
    dayFees: 100n,
  })
})

it('a campaign for one lap is used up by one lap', async () => {
  await fly(flight())
  net.sent = []
  now += 3_600_000
  expect(await refused(flight())).toEqual(['laps'])
})

it('loses only the fee when the market falls after the last check', async () => {
  net.market = 9_000_000n
  expect(await fly(flight())).toMatchObject({ state: 'failed', feePaid: 100n, returned: null })
  expect(net.usdc).toBe(5n * DOLLAR)
  expect(totals(books.read().laps, 'testnet', now)).toMatchObject({ open: 0, dayLoss: 0n, dayFees: 100n })
})

// --- Every rule, one at a time ---

const cases: [string, () => ReturnType<typeof flight>, string[]][] = [
  ['switched off', () => flight(rules({ enabled: false })), ['switch']],
  ['expired', () => flight(rules({ expiresAt: '2026-12-24T17:59:59Z' })), ['dates', 'deadline']],
  ['not started', () => flight(rules({ startsAt: '2026-12-25T00:00:00Z' })), ['dates']],
  ['without an end', () => flight(rules({ expiresAt: null })), ['dates', 'deadline']],
  ['a zero limit', () => flight(rules({}, { principal: '0' })), ['amount']],
  ['a zero loss limit', () => flight(rules({}, { dailyLoss: '0' })), ['loss']],
  ['a zero fee limit', () => flight(rules({}, { feePerLap: '0' })), ['fee']],
  [
    'too much money',
    () => flight(rules(), { plan: { amount: '10000001', floor: '9700001' }, evidence: { amount: '10000001' } }),
    ['amount', 'exposure'],
  ],
  ['an amount of nothing', () => flight(rules(), { plan: { amount: '0', floor: '0' }, evidence: { amount: '0' } }), ['amount']],
  ['a bigger loss than allowed', () => flight(rules(), { plan: { floor: '9699999' } }), ['floor']],
  ['a bigger fee than allowed', () => flight(rules(), { plan: { maxFee: '1001' } }), ['fee']],
  ['another receiver', () => flight(rules(), { plan: { destination: thief.publicKey() } }), ['receiver']],
  ['another account', () => flight(rules(), { plan: { account: thief.publicKey() } }), ['account']],
  ['a route nobody approved', () => flight(rules(), { plan: { route: 'C02' }, evidence: { route: 'C02' } }), ['route']],
  ['a payment that stays good too long', () => flight(rules(), { plan: { notAfter: START / 1_000 + 61 } }), ['deadline']],
  [
    'a longer deadline than any campaign may give',
    () => flight(rules({}, { secondsToLand: 9_999 }), { plan: { notAfter: START / 1_000 + 121 } }),
    ['deadline'],
  ],
  ['an old look at the market', () => flight(rules(), { evidence: { at: START - 31_000 } }), ['evidence']],
  ['a look from the future', () => flight(rules(), { evidence: { at: START + 1_000 } }), ['evidence']],
  ['a payment with the wrong number', () => flight(rules(), { plan: { sequence: '105' } }), ['balance']],
  ['an unsafe market', () => flight(rules(), { evidence: { safe: false, why: 'it would lose 4%' } }), ['market']],
  [
    'a market nobody could read',
    () => flight(rules(), { evidence: { safe: false, returned: null, problems: ['Horizon: no answer'] } }),
    ['evidence', 'market'],
  ],
  ['a market that would pay less than the payment allows', () => flight(rules(), { evidence: { returned: '9699999' } }), ['market']],
  ['changed code', () => flight(rules(), { evidence: { changed: ['reflector'] } }), ['code']],
  ['a changed list of coins', () => flight(rules({ manifest: 'bb'.repeat(32) })), ['manifest']],
  ['other rules than the plan was made for', () => flight(rules(), { plan: { campaign: 'cc'.repeat(32) } }), ['campaign']],
  ['no approval of the rules', () => flight(rules(), { grants: p => [yes('lap', planDigest(p), operator)] }), ['approval']],
  ['no approval of this lap', () => flight(rules(), { grants: p => [yes('campaign', p.campaign, approver)] }), ['approval']],
  [
    'approvals by strangers',
    () => flight(rules(), { grants: p => [yes('campaign', p.campaign, thief), yes('lap', planDigest(p), thief)] }),
    ['approval'],
  ],
  [
    'the operator approving their own rules',
    () => flight(rules(), { grants: p => [yes('campaign', p.campaign, operator), yes('lap', planDigest(p), operator)] }),
    ['approval'],
  ],
  [
    'approvals that ran out',
    () =>
      flight(rules(), {
        grants: p => [
          yes('campaign', p.campaign, approver, '2026-12-24T17:00:00Z'),
          yes('lap', planDigest(p), operator, '2026-12-24T17:00:00Z'),
        ],
      }),
    ['approval'],
  ],
  [
    'an approval with a later end written over it',
    () =>
      flight(rules(), {
        grants: p => [
          { ...yes('campaign', p.campaign, approver, '2026-12-24T17:00:00Z'), expiresAt: '2026-12-26T00:00:00Z' },
          yes('lap', planDigest(p), operator),
        ],
      }),
    ['approval'],
  ],
]
it.each(cases)('says no to %s', async (_, make, rule) => {
  expect((await refused(make())).sort()).toEqual(rule)
})

it('says no when the account is not as planned', async () => {
  for (const lie of [
    { frozen: true },
    { othersCanSign: true },
    { usdc: '9999999' },
    { spendableXlm: '999' },
    { account: thief.publicKey() },
    { at: START - 61_000, theirClock: START - 61_000 },
  ]) {
    net.lie = lie
    expect([lie, await refused(flight())]).toEqual([lie, ['balance']])
  }
})

it('says no when the clock of this computer is wrong', async () => {
  for (const off of [31_000, -31_000]) {
    net.lie = { theirClock: now + off }
    expect(await refused(flight())).toEqual(['clock'])
  }
})

it('will not take a look at the market that was changed after the operator signed', async () => {
  const f = flight(rules(), { evidence: { safe: false, why: 'it would lose 4%' } })
  expect(await refused({ ...f, evidence: { ...f.evidence, safe: true, why: null } })).toEqual(['evidence'])
})

it('needs three different people: approver, operator and paying account', async () => {
  const same = { approver: operator.publicKey(), operator: operator.publicKey() }
  const f = flight(rules(), { grants: p => [yes('campaign', p.campaign, operator), yes('lap', planDigest(p), operator)] })
  expect(await refused({ ...f, trust: same })).toEqual(['people'])
})

it('one rule that says no is enough for the signer too, whoever asks it', () => {
  const f = flight()
  const ask =
    (change: Partial<Parameters<Signer['sign']>[0]> = {}) =>
    () =>
      f.signer.sign({ bytes: write(f.plan), plan: f.plan, campaign: f.campaign, grants: f.grants, now, ...change })
  expect(ask()).toThrow('no money has been set aside')
  books.write(now, () => ({ type: 'lap', lap: planDigest(f.plan), plan: f.plan, kind: 'one lap' }))
  expect(ask({ grants: [f.grants[1]!] })).toThrow('the approver has not signed these rules')
  expect(ask({ grants: [f.grants[0]!] })).toThrow('the operator has not signed this exact lap')
  expect(ask({ campaign: { ...f.campaign, enabled: false } })).toThrow('switched off')
  expect(ask({ now: now + 61_000 })).toThrow('out of date')
  expect(ask({ bytes: write({ ...f.plan, destination: thief.publicKey() }) })).toThrow('the receiver is')
  expect(() =>
    new Signer({ network: 'testnet', key: thief, trust, books }).sign({
      bytes: write(f.plan),
      plan: f.plan,
      campaign: f.campaign,
      grants: f.grants,
      now,
    }),
  ).toThrow('does not hold that account')
  writeFileSync(books.stopFile, '')
  expect(ask()).toThrow('a stop is in force')
  rmSync(books.stopFile)
  expect(ask()().hash).toMatch(/^[0-9a-f]{64}$/)
})

// --- The payment itself ---

it('notices every change to the finished payment', () => {
  const plan = planFor(rules(), saw())
  expect(review(write(plan), plan)).toEqual([])
  const changes: [Partial<Plan>, string[]][] = [
    [{ destination: thief.publicKey() }, ['the receiver']],
    [{ amount: '20000000' }, ['the amount sent']],
    [{ floor: '1' }, ['the least that must arrive']],
    [{ maxFee: '999999' }, ['the highest fee']],
    [{ notAfter: plan.notAfter + 999 }, ['the last moment it can land']],
    [{ sequence: '7' }, ['the sequence number']],
    [{ account: thief.publicKey() }, ['the account']],
    [{ route: 'C02' }, ['the path']],
    [{ issuers: { ...issuers, USDC: thief.publicKey() } }, ['the coin sent', 'the coin received']],
  ]
  // The note holds the plan's fingerprint, so it changes with anything else.
  for (const [change, what] of changes)
    expect(review(write({ ...plan, ...change }), plan).map(w => w.split(' is ')[0])).toEqual([
      ...['the account', 'the sequence number', 'the highest fee', 'the last moment it can land'].filter(w => what.includes(w)),
      'the note',
      ...what.filter(w => !['the account', 'the sequence number', 'the highest fee', 'the last moment it can land'].includes(w)),
    ])

  const usdc = new Asset('USDC', issuers.USDC)
  const build = (more: (b: TransactionBuilder) => TransactionBuilder, op: object = {}) =>
    more(
      new TransactionBuilder(new Account(plan.account, (BigInt(plan.sequence) - 1n).toString()), {
        fee: plan.maxFee,
        networkPassphrase: PASSPHRASE.testnet,
        timebounds: { minTime: 0, maxTime: plan.notAfter },
        memo: Memo.hash(planDigest(plan)),
      }).addOperation(
        Operation.pathPaymentStrictSend({
          sendAsset: usdc,
          sendAmount: '1',
          destination: plan.destination,
          destAsset: usdc,
          destMin: '0.97',
          path: [Asset.native()],
          ...op,
        }),
      ),
    ).build()
  expect(review(build(b => b).toXDR(), plan)).toEqual([])
  expect(review(build(b => b.addOperation(Operation.accountMerge({ destination: thief.publicKey() }))).toXDR(), plan)).toContain(
    'the number of steps is 2, and the plan says 1',
  )
  expect(review(build(b => b, { source: thief.publicKey() }).toXDR(), plan)[0]).toContain("the step's own account")
  expect(review(build(b => Object.assign(b, { timebounds: { minTime: 1, maxTime: plan.notAfter } })).toXDR(), plan)).toEqual([
    'the first moment it can land is 1, and the plan says 0',
  ])
  expect(review(build(b => b.setLedgerbounds(1, 9)).toXDR(), plan)).toEqual(['it carries something that the plan does not'])
  expect(review(build(b => b.setExtraSigners([thief.publicKey()])).toXDR(), plan)).toEqual(['it carries something that the plan does not'])
  const signed = build(b => b)
  signed.sign(thief)
  expect(review(signed.toXDR(), plan)).toEqual(['somebody has already signed it'])
  expect(review(TransactionBuilder.buildFeeBumpTransaction(thief, '2000', signed, PASSPHRASE.testnet).toXDR(), plan)).toEqual([
    'it is wrapped inside another payment',
  ])
  expect(review('AAAA', plan)).toEqual(['it cannot be read'])
})

// --- Limits over time ---

const repeating = (tighter: Partial<Limits> = {}) => rules({ id: 'test-many', kind: 'repeating' }, tighter)

it('repeats only after one lap has come home, not too often, and only so many times', async () => {
  expect(await refused(flight(repeating()))).toEqual(['laps'])
  await fly(flight())
  for (let i = 0; i < 2; i++) {
    now += 600_000
    expect((await fly(flight(repeating({ laps: 2 })))).state).toBe('reconciled')
  }
  net.sent = []
  now += 590_000
  expect(await refused(flight(repeating()))).toContain('laps')
  now += 86_400_000 - 1_200_000
  expect(await refused(flight(repeating({ laps: 2 })))).toEqual(['laps'])
})

it('counts losses for a day and for good, and a gain or a new campaign does not wipe them', async () => {
  net.market = 9_700_000n // the worst that is allowed: 3 cents a lap
  const seen = { evidence: { returned: '9700000' } }
  await fly(flight(rules(), seen))
  net.sent = []
  // 3 cents are gone, so with a limit of 5 cents another lap that could lose 3 is too much.
  expect(await refused(flight(rules({ id: 'fresh-start' }, { dailyLoss: '500000' }), seen))).toEqual(['loss'])
  now += 86_400_001
  net.market = 10_200_000n
  await fly(flight(rules({ id: 'good-day' }), { evidence: { returned: '10200000' } }))
  net.sent = []
  expect(totals(books.read().laps, 'testnet', now)).toMatchObject({ dayLoss: 0n, totalLoss: 300_000n })
  expect(await refused(flight(rules({ id: 'another' }, { totalLoss: '599999' })))).toEqual(['loss'])
})

it('counts the fees of a day, also of laps that lost nothing else', async () => {
  await fly(flight()) // it paid 100, and the next one could pay 1000
  net.sent = []
  expect(await refused(flight(rules({ id: 'next' }, { dailyFees: '1099' })))).toEqual(['fee'])
  expect((await fly(flight(rules({ id: 'next' }, { dailyFees: '1100' })))).state).toBe('reconciled')
})

it('two programs cannot both take the last of the money', async () => {
  const [a, b] = [flight(rules({ id: 'lap-a' })), flight(rules({ id: 'lap-b' }))]
  const other = new Books(books.file)
  const results = await Promise.allSettled([
    fly(a),
    fly({ ...b, books: other, signer: new Signer({ network: 'testnet', key: account, trust, books: other }) }),
  ])
  expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(new Set(net.sent).size).toBe(1)
  writeFileSync(`${books.file}.lock`, '1')
  expect(() => books.stop(now, 'x')).toThrow('another program is writing in the books')
})

it('refuses to go on with books that were edited, cut short or ahead of the clock', async () => {
  await fly(flight())
  const text = readFileSync(books.file, 'utf8')
  const lines = text.split('\n')
  for (const changed of [text.replace('9960000', '9999999'), [...lines.slice(0, 1), ...lines.slice(2)].join('\n'), text.slice(0, -5)]) {
    writeFileSync(books.file, changed)
    expect(() => books.read()).toThrow(/the books|a lap cannot go/)
  }
  writeFileSync(books.file, text)
  net.sent = []
  now -= 3_600_000
  expect(await refused(flight(rules({ id: 'back-in-time' })))).toContain('clock')
})

it('notices when the books were deleted, or when somebody else used the key', async () => {
  const campaign = rules()
  await fly(flight(campaign))
  net.sent = []
  const blank = emptyBooks()
  // Every memory of the first lap is gone, but the account on Stellar still counts it.
  expect(await fly({ ...flight(campaign), books: blank }).catch((e: Denied) => e.reasons.map(r => r.rule))).toEqual(['books'])
  // Rules approved on top of the old books do not work with blank ones either.
  const later = rules({ id: 'later', startsFrom: { books: books.read().last, sequence: String(net.sequence) } })
  expect(await fly({ ...flight(later), books: blank }).catch((e: Denied) => e.reasons.map(r => r.why))).toEqual([
    'the books are not the ones that the approver saw',
  ])
  net.sequence++
  expect(await refused(flight(rules({ id: 'next' })))).toEqual(['books'])
  expect(net.sent).toEqual([])
})

// --- When things go wrong ---

it('a crash at any moment never pays twice and never loses track', async () => {
  for (const when of ['before sending', 'after sending'] as const) {
    books = emptyBooks()
    net.sequence = 100n
    const f = flight()
    let crashed = false
    const broken: Rail = {
      ...f.rail,
      find: async hash => {
        if (!crashed && (when === 'before sending' || net.sent.length)) throw (crashed = true) && new Error('the power went out')
        return f.rail.find(hash)
      },
    }
    net.sent = []
    await expect(fly({ ...f, rail: broken })).rejects.toThrow('the power went out')
    expect(books.read().laps[0]!.state).toBe('submitted')
    expect(await refusedWhileOpen()).toContain('at once')
    const [lap] = await recover({ ...f, rail: broken })
    expect(lap).toMatchObject({ state: 'reconciled', returned: 9_960_000n })
    expect(new Set(net.sent).size).toBe(1)
    expect(await recover(f)).toEqual([])
  }
})
async function refusedWhileOpen() {
  const error = await fly(flight(rules({ id: 'second' }))).catch(e => e)
  return (error as Denied).reasons.map(r => r.rule)
}

it('calls a payment dead only when the network has passed its deadline without it', async () => {
  const f = flight()
  const deaf = { ...f.rail, send: async (bytes: string) => void net.sent.push(bytes) }
  const began = now
  expect(await fly({ ...f, rail: deaf })).toMatchObject({ state: 'expired' })
  expect(now - began).toBeGreaterThan(70_000)
  expect(new Set(net.sent).size).toBe(1) // tried again and again, always with the same bytes
  expect(totals(books.read().laps, 'testnet', now)).toMatchObject({ exposure: 0n, dayTurnover: 0n })
})

it('does not call a lap dead when the provider has forgotten that far back', async () => {
  const f = flight()
  await expect(fly({ ...f, rail: { ...f.rail, find: async () => Promise.reject(new Error('gone')) } })).rejects.toThrow('gone')
  now += 30 * 86_400_000
  net.oldest = now / 1_000 - 7 * 86_400
  await expect(recover(f)).rejects.toThrow('no longer remembers that far back')
  expect(books.read().laps[0]!.state).toBe('submitted')
})

it('never takes the same lap twice, and starts nothing while an old one is unsettled', async () => {
  const f = flight()
  const id = planDigest(f.plan)
  books.write(now, () => ({ type: 'lap', lap: id, plan: f.plan, kind: 'one lap' }))
  books.move(now, id, 'expired')
  expect(await refused(f)).toEqual(['repeat'])
  const old = flight(rules({ id: 'left-behind' }))
  books.write(now, () => ({ type: 'lap', lap: planDigest(old.plan), plan: old.plan, kind: 'one lap' }))
  now += 601_000
  expect(await refused(flight(rules({ id: 'next' }, { lapsAtOnce: 2, openExposure: '20000000' })))).toEqual(['unresolved'])
})

it('stops when the record of a lap is strange in any way', async () => {
  const strange: [Partial<Found>, Partial<Holdings>, string][] = [
    [{ feePaid: '1001' }, { spendableXlm: String(20n * DOLLAR - 1_001n) }, 'the fee was 1001, over the most we offered'],
    [{ returned: null }, { usdc: String(4n * DOLLAR) }, 'the network did not say how much came home'],
    [{ returned: '9699999' }, { usdc: String(4n * DOLLAR + 9_699_999n) }, 'less came home than the payment allowed'],
    [{}, { spendableXlm: String(20n * DOLLAR - 101n) }, "the account's XLM changed by -101, and the lap explains -100"],
  ]
  for (const [found, after, why] of strange) {
    books = emptyBooks()
    Object.assign(net, { usdc: 5n * DOLLAR, xlm: 20n * DOLLAR, sequence: 100n, landed: new Map() })
    const f = flight()
    const odd: Rail = {
      ...f.rail,
      holdings: async who => ({ ...(await f.rail.holdings(who)), ...(net.landed.size ? after : {}) }),
      find: async hash => {
        const answer = await f.rail.find(hash)
        return { ...answer, found: answer.found && { ...answer.found, ...found } }
      },
    }
    expect((await fly({ ...f, rail: odd })).state).toBe('confirmed')
    expect(books.read().stopped).toBe(why)
  }
})

it('a stop keeps a signed payment from being sent, and its deadline ends it', async () => {
  const f = flight()
  const id = planDigest(f.plan)
  books.write(now, () => ({ type: 'lap', lap: id, plan: f.plan, kind: 'one lap' }))
  books.move(now, id, 'signed', f.signer.sign({ bytes: write(f.plan), plan: f.plan, campaign: f.campaign, grants: f.grants, now }))
  writeFileSync(books.stopFile, '')
  expect(await follow({ ...f, id })).toMatchObject({ state: 'expired' })
  expect(net.sent).toEqual([])
})

it('stops everything when a single unit is unexplained, until a person lifts it', async () => {
  const f = flight()
  const first = await f.rail.holdings(account.publicKey())
  const leaky: Rail = {
    ...f.rail,
    holdings: async who => (net.landed.size ? { ...(await f.rail.holdings(who)), usdc: String(net.usdc - 1n) } : first),
  }
  expect(await fly({ ...f, rail: leaky })).toMatchObject({ state: 'confirmed' })
  expect(books.read().stopped).toContain("the account's dollars changed by -40001, and the lap explains -40000")
  net.sent = []
  expect(await refused(flight(rules({ id: 'next' })))).toEqual(expect.arrayContaining(['stopped', 'at once']))
  expect(() => books.release(now, 'owner')).toThrow('a lap is still open')
  await recover(f)
  books.release(now, 'owner')
  expect((await fly(flight(rules({ id: 'next' })))).state).toBe('reconciled')
})
