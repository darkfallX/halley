import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest } from '@orbit/domain'
import { Account, Asset, Keypair, Memo, Operation, StrKey, type Transaction, TransactionBuilder } from '@stellar/stellar-sdk'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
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
  NOBODY,
  PASSPHRASE,
  type Plan,
  type Rail,
  type Trust,
  Signer,
  type Ask,
  campaignDigest,
  deny,
  floorOf,
  fly,
  follow,
  grantBytes,
  type HorizonAccount,
  holdingsOf,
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
  expect(books.read().stopped).toBeNull()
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
  const other = build(b => b.clearOperations().addOperation(Operation.accountMerge({ destination: thief.publicKey() })))
  expect(review(other.toXDR(), plan)).toEqual(['the step is accountMerge'])
})

it('writes a payment only for a route and coins that it knows', () => {
  const plan = planFor(rules(), saw(), { route: 'C02' })
  const { operations } = TransactionBuilder.fromXDR(write(plan), PASSPHRASE.testnet) as Transaction
  const { path } = operations[0] as Operation.PathPaymentStrictSend
  expect(path).toEqual([new Asset('EURC', issuers.EURC), Asset.native()])
  expect(() => write({ ...plan, route: 'C09' })).toThrow('unknown route C09')
  const strange = (more: object) => () => write({ ...plan, issuers: { ...issuers, ...more } as Plan['issuers'] })
  expect(strange({ XLM: thief.publicKey() })).toThrow('wrong issuer for XLM')
  expect(strange({ EURC: null })).toThrow('wrong issuer for EURC')
  expect([...StrKey.decodeEd25519PublicKey(NOBODY)]).toEqual(Array(32).fill(0))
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

// --- Every limit on its last allowed value, and on the next one ---

const DAY = 86_400_000
/** One lap that every rule says yes to, and what the rules say after a change. */
type Change = Omit<Partial<Ask>, 'plan' | 'evidence' | 'holdings'> & {
  plan?: Partial<Plan>
  evidence?: Partial<Evidence>
  holdings?: Partial<Holdings> | null
}
function asks({ campaign = rules(), plan: p, evidence: e, holdings: h, ...more }: Change = {}) {
  const evidence = saw(e)
  const plan = planFor(campaign, evidence, p)
  const holdings = {
    at: now,
    theirClock: now,
    account: account.publicKey(),
    usdc: '50000000',
    spendableXlm: '200000000',
    sequence: '100',
    frozen: false,
    othersCanSign: false,
    ...h,
  }
  const grants = [yes('campaign', campaignDigest(campaign), approver), yes('lap', planDigest(plan), operator)]
  return { campaign, trust, grants, manifest, plan, evidence, holdings: h === null ? null : holdings, books: books.read(), now, ...more }
}
const whys = (change?: Change) => deny(asks(change)).map(r => r.why)
/** Writes a lap into the books as if it had been flown at that time. */
function flown(
  at: number,
  plan: Partial<Plan>,
  to: 'open' | 'reconciled' | 'failed' | 'expired' = 'reconciled',
  kind: Campaign['kind'] = 'one lap',
) {
  const whole = planFor(rules({ id: 'an-older-one' }), saw(), plan)
  const lap = planDigest(whole)
  books.write(at, () => ({ type: 'lap', lap, plan: whole, kind }))
  if (to === 'open') return
  if (to === 'expired') return books.move(at, lap, 'expired')
  books.move(at, lap, 'signed', { hash: 'ab', bytes: 'cd' })
  books.move(at, lap, 'submitted')
  if (to === 'failed') return books.move(at, lap, 'failed', { ledger: 1, feePaid: '100' })
  books.move(at, lap, 'confirmed', { ledger: 1, feePaid: '100', returned: '9960000' })
  books.move(at, lap, 'reconciled')
}

it('says yes on the last allowed value and no on the next one', () => {
  const iso = (ms: number) => new Date(ms).toISOString()
  const at = (tighter: Partial<Limits>) => rules({}, tighter)
  const edges: [string, Change, Change, string][] = [
    ['start', { campaign: rules({ startsAt: iso(START) }) }, { campaign: rules({ startsAt: iso(START + 1) }) }, 'has not started'],
    [
      'end',
      { campaign: rules({ expiresAt: iso(START + 60_000) }) },
      { campaign: rules({ expiresAt: iso(START + 59_999) }) },
      'stay good for too long',
    ],
    ['amount', {}, { campaign: at({ principal: '9999999' }) }, 'the amount would be 10000000, over the limit of 9999999'],
    ['exposure', {}, { campaign: at({ openExposure: '9999999' }) }, 'the money out at once would be'],
    [
      'turnover',
      { campaign: at({ dailyTurnover: '10000000' }) },
      { campaign: at({ dailyTurnover: '9999999' }) },
      'the money moved in 24 hours',
    ],
    ['loss of a day', { campaign: at({ dailyLoss: '300000' }) }, { campaign: at({ dailyLoss: '299999' }) }, 'the worst loss in 24 hours'],
    ['loss for good', { campaign: at({ totalLoss: '300000' }) }, { campaign: at({ totalLoss: '299999' }) }, 'the worst loss altogether'],
    ['fee', {}, { campaign: at({ feePerLap: '999' }) }, 'the fee would be 1000'],
    ['fees of a day', { campaign: at({ dailyFees: '1000' }) }, { campaign: at({ dailyFees: '999' }) }, 'the fees in 24 hours'],
    [
      'floor',
      { plan: { floor: '10000000' }, evidence: { returned: '10000000' } },
      { plan: { floor: '10000001' }, evidence: { returned: '10000001' } },
      'a bigger loss than the rules do',
    ],
    [
      'smallest loss limit',
      { campaign: at({ lapLossBps: 1 }), plan: { floor: '9999000' }, evidence: { returned: '9999000' } },
      { campaign: at({ lapLossBps: 0 }), plan: { floor: '10000000' }, evidence: { returned: '10000000' } },
      'a bigger loss than the rules do',
    ],
    [
      'largest loss limit',
      { campaign: at({ lapLossBps: 9_999 }) },
      { campaign: at({ lapLossBps: 10_000 }) },
      'a bigger loss than the rules do',
    ],
    ['deadline', { plan: { notAfter: START / 1_000 + 1 } }, { plan: { notAfter: START / 1_000 } }, 'the payment is out of date'],
    [
      'longest deadline',
      { campaign: at({ secondsToLand: 999 }), plan: { notAfter: START / 1_000 + 120 } },
      { campaign: at({ secondsToLand: 999 }), plan: { notAfter: START / 1_000 + 121 } },
      'stay good for too long',
    ],
    ['age of the look', { evidence: { at: START - 30_000 } }, { evidence: { at: START - 30_001 } }, 'the look at the market is too old'],
    [
      'oldest look ever',
      { campaign: at({ evidenceAgeSeconds: 999 }), evidence: { at: START - 120_000 } },
      { campaign: at({ evidenceAgeSeconds: 999 }), evidence: { at: START - 120_001 } },
      'the look at the market is too old',
    ],
    ['a look from now', { evidence: { at: START } }, { evidence: { at: START + 1 } }, 'the look at the market is too old'],
    [
      'shortest age',
      { campaign: at({ evidenceAgeSeconds: 1 }) },
      { campaign: at({ evidenceAgeSeconds: 0 }) },
      'the look at the market is too old',
    ],
    ['what would come home', { evidence: { returned: '9700000' } }, { evidence: { returned: '9699999' } }, 'would pay back less'],
    [
      'age of the account',
      { holdings: { at: START - 60_000, theirClock: START - 60_000 } },
      { holdings: { at: START - 60_001, theirClock: START - 60_001 } },
      'the look at the account is out of date',
    ],
    ['an account from now', {}, { holdings: { at: START + 1, theirClock: START + 1 } }, 'the look at the account is out of date'],
    [
      'clock ahead',
      { holdings: { theirClock: START + 30_000 } },
      { holdings: { theirClock: START + 30_001 } },
      "this computer's clock is wrong",
    ],
    [
      'clock behind',
      { holdings: { theirClock: START - 30_000 } },
      { holdings: { theirClock: START - 30_001 } },
      "this computer's clock is wrong",
    ],
    ['dollars', { holdings: { usdc: '10000000' } }, { holdings: { usdc: '9999999' } }, 'does not hold enough'],
    ['lumens', { holdings: { spendableXlm: '1000' } }, { holdings: { spendableXlm: '999' } }, 'does not hold enough'],
    ['open laps', {}, { campaign: at({ lapsAtOnce: 0 }) }, 'the limit for laps at once is zero'],
  ]
  for (const [name, last, next, why] of edges) {
    expect(whys(last), `${name}, the last that is allowed`).toEqual([])
    expect(whys(next), `${name}, one more`).toEqual([expect.stringContaining(why)])
  }
})

it('takes a limit of one unit for one unit, and a limit of zero for nothing at all', () => {
  const fee = (limit: string, maxFee: string) => whys({ campaign: rules({}, { feePerLap: limit }), plan: { maxFee } })
  expect(fee('1', '1')).toEqual([])
  expect(fee('1', '2')).toEqual(['the fee would be 2, over the limit of 1'])
  expect(fee('0', '0')).toEqual(['the limit for the fee is zero'])
  expect(whys({ plan: { amount: '1', floor: '1' }, evidence: { amount: '1', returned: '1' } })).toEqual([])
})

it('is over at the very moment the campaign ends, and says so', () => {
  const ends = (ms: number) => whys({ campaign: rules({ expiresAt: new Date(ms).toISOString() }) })
  expect(ends(START)).toContain('the campaign has expired')
  expect(ends(START + 1)).not.toContain('the campaign has expired')
  expect(whys({ campaign: rules({ expiresAt: null }) })).toContain('the campaign has no end')
})

it('counts every single thing it does not know as a no', () => {
  const missing: [Change, string][] = [
    [{ campaign: rules({ id: null }) }, 'the campaign has no name'],
    [{ campaign: rules({ startsAt: null }) }, 'the campaign has no start'],
    [{ campaign: rules({ manifest: null }) }, 'nobody has approved the list of coins'],
    [{ campaign: rules({ manifest: 'bb'.repeat(32) }) }, 'the list of coins has changed since it was approved'],
    [{ campaign: rules({ destination: null }) }, 'no receiver has been chosen'],
    [{ plan: { destination: thief.publicKey() } }, 'the plan pays somebody else'],
    [{ campaign: rules({ startsFrom: { books: null, sequence: '100' } }) }, 'nobody has looked at the books'],
    [{ campaign: rules({ startsFrom: { books: 'new', sequence: null } }) }, "the account's number was not written down"],
    [{ holdings: null }, 'the account has not been looked at'],
    [{ evidence: { returned: null } }, 'would pay back less'],
    [{ evidence: { problems: ['no answer'] } }, 'we could not see everything: no answer'],
    [{ evidence: { changed: ['a', 'b'] } }, 'the code changed in a, b'],
    [{ evidence: { route: 'C02' } }, 'the look at the market was for something else'],
    [{ evidence: { amount: '9999999' } }, 'the look at the market was for something else'],
    [{ plan: { evidence: 'ee'.repeat(32) } }, 'the look at the market was for something else'],
    [
      { campaign: rules({ routes: ['C01', 'C09'] }), plan: { route: 'C09' }, evidence: { route: 'C09' } },
      'route C09 has not been approved',
    ],
    [{ holdings: { sequence: '99' }, plan: { sequence: '100' } }, 'the account has sent something that is not in the books'],
  ]
  for (const [change, why] of missing) expect(whys(change), why).toEqual([expect.stringContaining(why)])
  expect(whys({ evidence: { safe: false } })).toEqual(['the market does not look safe now'])
  expect(whys({ evidence: { safe: false, why: 'it would lose 4%' } })).toEqual(['the market does not look safe now: it would lose 4%'])
  expect(whys({ campaign: rules({ account: null }) })).toEqual(['no account has been chosen'])
  expect(whys({ trust: { approver: null, operator: operator.publicKey() } })).toEqual([
    'nobody has been named to approve this',
    'the approver has not signed these rules',
  ])
  expect(whys({ trust: { approver: approver.publicKey(), operator: null } })).toEqual([
    'nobody has been named to approve this',
    'the operator has not signed this exact lap',
  ])
})

it('takes an approval only for exactly this, from exactly this person, and only until it ends', () => {
  const f = asks()
  const campaign = campaignDigest(f.campaign)
  const [rulesYes, lapYes] = f.grants as [Grant, Grant]
  const other = asks({ campaign: rules({ id: 'another' }) })
  const cases: [Grant[], string[]][] = [
    [[rulesYes, lapYes], []],
    // Real signatures by the right people, but for other rules and for another lap.
    [[other.grants[0]!, lapYes], ['the approver has not signed these rules']],
    [[rulesYes, other.grants[1]!], ['the operator has not signed this exact lap']],
    // A yes to the rules is not a yes to a lap, even with the same fingerprint.
    [[{ ...rulesYes, to: 'lap' }, lapYes], ['the approver has not signed these rules']],
    [[yes('lap', campaign, approver), lapYes], ['the approver has not signed these rules']],
    [[{ ...rulesYes, signature: lapYes.signature }, lapYes], ['the approver has not signed these rules']],
    [[{ ...rulesYes, signature: 'not a signature' }, lapYes], ['the approver has not signed these rules']],
    [[yes('campaign', campaign, approver, new Date(START).toISOString()), lapYes], ['the approver has not signed these rules']],
    [[yes('campaign', campaign, approver, new Date(START + 1).toISOString()), lapYes], []],
    [[yes('campaign', campaign, approver, '2027'), lapYes], ['the approver has not signed these rules']],
  ]
  for (const [grants, why] of cases) expect(deny({ ...f, grants }).map(r => r.why)).toEqual(why)
  expect(
    deny({ ...f, trust: { approver: 'not a key', operator: operator.publicKey() }, grants: [{ ...rulesYes, by: 'not a key' }, lapYes] }),
  ).toHaveLength(1)
})

it('counts a day to the last millisecond, and a loss for good', () => {
  flown(START, {})
  const day = (at: number) => totals(books.read().laps, 'testnet', at)
  expect(day(START + DAY - 1)).toEqual({ open: 0, exposure: 0n, dayTurnover: DOLLAR, dayLoss: 40_000n, totalLoss: 40_000n, dayFees: 100n })
  expect(day(START + DAY)).toEqual({ open: 0, exposure: 0n, dayTurnover: 0n, dayLoss: 0n, totalLoss: 40_000n, dayFees: 0n })
  expect(totals(books.read().laps, 'mainnet', START)).toMatchObject({ dayTurnover: 0n, totalLoss: 0n })
  // Until an open lap is settled, the worst that was allowed counts, however long ago it was.
  flown(START + 1, { sequence: '102' }, 'open')
  expect(day(START + 9 * DAY)).toEqual({
    open: 1,
    exposure: DOLLAR,
    dayTurnover: DOLLAR,
    dayLoss: 300_000n,
    totalLoss: 340_000n,
    dayFees: 1_000n,
  })
})

it('lets a campaign repeat only after a first lap that was just like it', () => {
  const later = START + 700_000
  const why = 'a single approved lap must come home on this route first'
  const says = (sequence: string) => {
    now = later
    const campaign = rules({ id: 'test-many', kind: 'repeating', startsFrom: { books: 'new', sequence } })
    return whys({ campaign, holdings: { sequence }, plan: { sequence: String(BigInt(sequence) + 1n) } })
  }
  const first: [Partial<Plan>, Parameters<typeof flown>[2], Campaign['kind'], string[]][] = [
    [{}, 'reconciled', 'one lap', []],
    [{}, 'reconciled', 'repeating', [why]],
    [{}, 'failed', 'one lap', [why]],
    [{}, 'expired', 'one lap', [why]],
    [{ route: 'C02' }, 'reconciled', 'one lap', [why]],
    [{ account: thief.publicKey() }, 'reconciled', 'one lap', [why]],
    [{ network: 'mainnet' }, 'reconciled', 'one lap', [why]],
  ]
  for (const [plan, to, kind, expected] of first) {
    books = emptyBooks()
    now = START
    flown(START, plan, to, kind)
    expect(says('101'), JSON.stringify([plan, to, kind])).toEqual(expected)
  }
})

it('waits the whole time between two laps, and counts only laps that happened', () => {
  flown(START, {})
  const many = (tighter: Partial<Limits> = {}) => repeatingFrom('101', tighter)
  const repeatingFrom = (sequence: string, tighter: Partial<Limits>) =>
    whys({
      campaign: rules({ id: 'test-many', kind: 'repeating', startsFrom: { books: 'new', sequence } }, tighter),
      holdings: { sequence },
      plan: { sequence: String(BigInt(sequence) + 1n) },
    })
  now = START + 599_999
  expect(many()).toEqual(['it is too soon after the last lap'])
  now++
  expect(many()).toEqual([])
  expect(many({ minutesApart: 1 })).toEqual([])
  expect(many({ minutesApart: 0 })).toEqual(['it is too soon after the last lap'])
  expect(many({ laps: 0 })).toEqual(['this campaign has used all of its laps'])
})

it('leaves an open lap ten minutes, and then asks for help before anything new', () => {
  flown(START, {}, 'open')
  const next = rules({ id: 'next' }, { lapsAtOnce: 2, openExposure: '20000000' })
  now = START + 600_000
  expect(whys({ campaign: next })).toEqual([])
  now++
  expect(whys({ campaign: next })).toEqual(['an older lap was never settled'])
  expect(whys({ campaign: rules({ id: 'next' }, { openExposure: '20000000' }) })).toContain('another lap is still open')
})

it('knows the number that the account should have from the laps that reached Stellar', () => {
  const after = (laps: () => void, sequence: string) => {
    books = emptyBooks()
    laps()
    return whys({ holdings: { sequence }, plan: { sequence: String(BigInt(sequence) + 1n) } })
  }
  const foreign = 'the account has sent something that is not in the books'
  expect(after(() => flown(START, { sequence: '105' }, 'failed'), '105')).toEqual([])
  expect(after(() => flown(START, { sequence: '105' }, 'expired'), '105')).toEqual([foreign])
  expect(after(() => flown(START, { sequence: '105', account: thief.publicKey() }), '105')).toEqual([foreign])
  expect(after(() => flown(START, { sequence: '105', network: 'mainnet' }), '105')).toEqual([foreign])
  // The highest one counts, in whatever order they were written down.
  expect(after(() => (flown(START, { sequence: '105' }, 'failed'), flown(START, { sequence: '103' }, 'failed')), '105')).toEqual([])
  expect(after(() => flown(START, { sequence: '99' }, 'failed'), '100')).toEqual([])
})

// --- The signer, the file, the account and the books on their own ---

it('puts a signature on the payment that Stellar accepts, and only that one', async () => {
  const f = flight()
  expect((await fly(f)).hash).toMatch(/^[0-9a-f]{64}$/)
  const tx = TransactionBuilder.fromXDR(net.sent[0]!, PASSPHRASE.testnet)
  expect(tx.signatures).toHaveLength(1)
  expect(account.verify(tx.hash(), tx.signatures[0]!.signature.toBytes())).toBe(true)
  // Once signed, it can never be signed again.
  expect(() => f.signer.sign({ bytes: write(f.plan), plan: f.plan, campaign: f.campaign, grants: f.grants, now })).toThrow(
    'or it was signed before',
  )
})

it('the signer checks people, rules and time without trusting whoever asks', () => {
  const f = flight()
  books.write(now, () => ({ type: 'lap', lap: planDigest(f.plan), plan: f.plan, kind: 'one lap' }))
  const reasons = (change: Partial<Parameters<Signer['sign']>[0]>, people: Trust = trust) => {
    try {
      new Signer({ network: 'testnet', key: account, trust: people, books }).sign({
        bytes: write(f.plan),
        plan: f.plan,
        campaign: f.campaign,
        grants: f.grants,
        now,
        ...change,
      })
      return []
    } catch (error) {
      return (error as Denied).reasons.map(r => `${r.rule}: ${r.why}`)
    }
  }
  const changedRules = 'campaign: the rules are switched off, or are not the ones the plan was made for'
  expect(reasons({ campaign: rules({ id: 'swapped' }) })).toEqual([changedRules])
  expect(reasons({ now: f.plan.notAfter * 1_000 })).toEqual(['deadline: the payment is out of date'])
  expect(reasons({}, { approver: null, operator: trust.operator })).toEqual(['approval: the approver has not signed these rules'])
  expect(reasons({}, { approver: trust.approver, operator: null })).toEqual(['approval: the operator has not signed this exact lap'])
  expect(reasons({ now: f.plan.notAfter * 1_000 - 1 })).toEqual([])
  const off = rules({ enabled: false })
  const plan = planFor(off, f.evidence)
  books.write(now, () => ({ type: 'lap', lap: planDigest(plan), plan, kind: 'one lap' }))
  const grants = [yes('campaign', campaignDigest(off), approver), yes('lap', planDigest(plan), operator)]
  expect(reasons({ campaign: off, plan, bytes: write(plan), grants })).toEqual([changedRules])
})

it('checks every single field of the rules file', async () => {
  const good = { trust: { ...trust }, campaign: { ...rules(), manifest } }
  expect(readCampaign(good).campaign).toEqual(good.campaign)
  const wrong: [string, unknown[], string][] = [
    ['enabled', ['yes', 1, null], 'enabled must be'],
    ['id', ['ab', 'a'.repeat(41), 'Big', 'a b', 7], 'id must be'],
    ['network', ['futurenet', null], 'unknown network'],
    ['kind', ['many', null], 'unknown kind'],
    ['account', ['me', 7, account.secret()], 'account must be'],
    ['destination', ['me', 7], 'destination must be'],
    ['manifest', ['aa', 'AA'.repeat(32), 7], 'manifest must be'],
    ['routes', ['C01', null, [1]], 'routes must be'],
    ['startsAt', ['today', '2026-12-24', '2026-13-24T00:00:00Z', 7], 'startsAt must be'],
    ['expiresAt', ['2026-12-24T00:00:00+01:00'], 'expiresAt must be'],
    ['topUps', [true, null], 'can only be false'],
    ['borrowing', [true, null], 'can only be false'],
    ['otherPeoplesMoney', [true, null], 'can only be false'],
  ]
  for (const [field, values, why] of wrong)
    for (const value of values)
      expect(() => readCampaign({ ...good, campaign: { ...good.campaign, [field]: value } }), `${field}: ${value}`).toThrow(why)
  const from = (startsFrom: unknown) => () => readCampaign({ ...good, campaign: { ...good.campaign, startsFrom } })
  for (const value of ['old', 'aa', 7]) expect(from({ books: value, sequence: '1' })).toThrow('startsFrom.books must be')
  for (const value of ['-1', '1.5', '1'.repeat(20), 7])
    expect(from({ books: 'new', sequence: value })).toThrow('startsFrom.sequence must be')
  expect(from({ books: 'aa'.repeat(32), sequence: '1' })).not.toThrow()
  expect(from({ books: null, sequence: null })).not.toThrow()
  const limit = (name: string, value: unknown) => () =>
    readCampaign({ ...good, campaign: { ...good.campaign, limits: { ...limits, [name]: value } } })
  for (const name of ['principal', 'openExposure', 'dailyTurnover', 'dailyLoss', 'totalLoss', 'feePerLap', 'dailyFees'])
    expect(limit(name, 5)).toThrow(`${name} must be whole base units`)
  for (const name of ['lapLossBps', 'lapsAtOnce', 'laps', 'minutesApart', 'evidenceAgeSeconds', 'secondsToLand']) {
    for (const value of [-1, 1.5, '5']) expect(limit(name, value)).toThrow(`${name} must be a whole number`)
    expect(limit(name, 0)).not.toThrow()
  }
  for (const who of ['approver', 'operator'])
    expect(() => readCampaign({ ...good, trust: { ...trust, [who]: 7 } })).toThrow(`${who} must be`)
  for (const file of [null, 'text', [], { trust }]) expect(() => readCampaign(file)).toThrow('is not valid')
  expect(() => readCampaign({ ...good, more: 1 })).toThrow('the file has missing or unknown fields: more')
})

it('reads from Stellar what an account can really spend', () => {
  const me = account.publicKey()
  const usdc = { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: issuers.USDC, balance: '7.0000000', is_authorized: true }
  const seen: HorizonAccount = {
    account_id: me,
    sequence: '42',
    subentry_count: 3,
    num_sponsoring: 2,
    num_sponsored: 1,
    signers: [{ key: me, weight: 1 }],
    balances: [
      { ...usdc, asset_issuer: thief.publicKey(), balance: '900.0000000' }, // the same name from somebody else is another coin
      { ...usdc, selling_liabilities: '2.0000000' },
      { asset_type: 'native', balance: '10.0000000', selling_liabilities: '1.0000000' },
    ],
  }
  const read = (change: Partial<HorizonAccount> = {}) => holdingsOf({ ...seen, ...change }, issuers.USDC, 5, 6)
  // Stellar keeps back half an XLM for each of 2 + 3 + 2 - 1 things.
  expect(read()).toEqual({
    at: 5,
    theirClock: 6,
    account: me,
    usdc: '50000000',
    spendableXlm: '60000000',
    sequence: '42',
    frozen: false,
    othersCanSign: false,
  })
  const lumens = (balance: string) => read({ balances: [{ asset_type: 'native', balance }] }).spendableXlm
  expect([lumens('3.0000001'), lumens('3.0000000'), lumens('2.9999999')]).toEqual(['1', '0', '0'])
  expect(read({ balances: [] })).toMatchObject({ usdc: '0', spendableXlm: '0', frozen: true })
  expect(read({ balances: [{ ...usdc, is_authorized: false }] }).frozen).toBe(true)
  expect(read({ signers: [{ key: thief.publicKey(), weight: 1 }] }).othersCanSign).toBe(true)
  expect(read({ signers: [{ key: thief.publicKey(), weight: 0 }] }).othersCanSign).toBe(false)
})

it('never takes books that it cannot read for empty ones', () => {
  const folder = join(shelf, 'not-a-file')
  mkdirSync(join(folder, 'books.jsonl'), { recursive: true })
  const unreadable = new Books(join(folder, 'books.jsonl'))
  expect(() => unreadable.read()).toThrow(/EISDIR/)
  expect(() => unreadable.stop(now, 'x')).toThrow(/EISDIR/)
  // Whatever went wrong, the lock is not left behind.
  expect(() => readFileSync(`${unreadable.file}.lock`)).toThrow(/ENOENT/)
})

it('starts books in a folder that is not there yet, and says so if the folder goes away', () => {
  const folder = join(shelf, 'not', 'yet')
  const fresh = new Books(join(folder, 'books.jsonl'))
  expect(fresh.read().laps).toEqual([])
  fresh.stop(now, 'the first line')
  expect(fresh.read().stopped).toBe('the first line')
  rmSync(folder, { recursive: true })
  expect(() => fresh.stop(now, 'x')).toThrow(/ENOENT/)
})

it('names the line where the books were changed', () => {
  for (const why of ['one', 'two', 'three']) books.stop(now, why)
  writeFileSync(books.file, readFileSync(books.file, 'utf8').replace('"two"', '"2"'))
  expect(() => books.read()).toThrow('the books have been changed at line 3')
})

it('does not believe a step that cannot happen, even in books that look whole', () => {
  const { plan } = flight()
  const lap = planDigest(plan)
  const written = (...entries: object[]) => {
    let before = ''
    const lines = entries.map((entry, n) => {
      const line = { n, at: now, before, entry }
      before = digest('canary/books', line)
      return `${JSON.stringify(line)}\n`
    })
    writeFileSync(books.file, lines.join(''))
    return () => books.read()
  }
  const begun = { type: 'lap', lap, plan, kind: 'one lap' }
  const move = (to: string) => ({ type: 'moved', lap, to })
  expect(written(begun, move('signed'))().laps[0]!.state).toBe('signed')
  expect(written(begun, move('reconciled'))).toThrow('a lap cannot go from reserved to reconciled')
  expect(written(move('signed'))).toThrow('a lap cannot go from nothing to signed')
})

it('still writes when somebody has just deleted the lock by hand', () => {
  books.write(now, () => {
    rmSync(`${books.file}.lock`)
    return { type: 'stopped', why: 'x' }
  })
  expect(books.read().stopped).toBe('x')
})

it('keeps the first reason for a stop, and never lets time run backwards', () => {
  const blank = books.read()
  expect(blank).toMatchObject({ laps: [], stopped: null, newest: 0, last: 'new' })
  books.stop(now, 'first')
  books.stop(now - 5_000, 'second')
  expect(books.read()).toMatchObject({ stopped: 'first', newest: now })
  writeFileSync(books.stopFile, '')
  books.release(now + 1, 'owner')
  expect(books.read()).toMatchObject({ stopped: `the file ${books.stopFile} is there`, newest: now + 1 })
  rmSync(books.stopFile)
  expect(books.read().stopped).toBeNull()
  expect(books.read().marks.has('new') && books.read().marks.has(books.read().last)).toBe(true)
})

it('moves a lap only along the way it can really go', () => {
  const { plan } = flight()
  const id = planDigest(plan)
  const lap = { type: 'lap', lap: id, plan, kind: 'one lap' } as const
  expect(() => books.move(now, id, 'signed')).toThrow('a lap cannot go from nothing to signed')
  books.write(now, () => lap)
  expect(() => books.move(now, id, 'reconciled')).toThrow('a lap cannot go from reserved to reconciled')
  expect(books.read().laps).toEqual([
    {
      id,
      plan,
      kind: 'one lap',
      state: 'reserved',
      at: now,
      changedAt: now,
      hash: null,
      bytes: null,
      ledger: null,
      feePaid: 0n,
      returned: null,
    },
  ])
  books.move(now + 1, id, 'signed', { hash: 'ab', bytes: 'cd' })
  books.move(now + 2, id, 'submitted')
  books.move(now + 3, id, 'confirmed', { ledger: 7, feePaid: '100', returned: '5' })
  expect(books.read().laps[0]).toMatchObject({
    state: 'confirmed',
    at: now,
    changedAt: now + 3,
    hash: 'ab',
    bytes: 'cd',
    ledger: 7,
    feePaid: 100n,
    returned: 5n,
  })
  // The same lap twice, or a lap under another name, makes the books worthless.
  books.write(now + 4, () => lap)
  expect(() => books.read()).toThrow('a lap that does not match its plan')
  books = emptyBooks()
  books.write(now, () => ({ ...lap, lap: 'ff'.repeat(32) }))
  expect(() => books.read()).toThrow('a lap that does not match its plan')
})

it('asks again every few seconds, and an answer that is only just late enough counts', async () => {
  const f = flight()
  const id = planDigest(f.plan)
  books.write(now, () => ({ type: 'lap', lap: id, plan: f.plan, kind: 'one lap' }))
  books.move(now, id, 'signed', f.signer.sign({ bytes: write(f.plan), plan: f.plan, campaign: f.campaign, grants: f.grants, now }))
  let asked = 0
  const waits: number[] = []
  const quiet: Rail = {
    ...f.rail,
    // The first time after the deadline and ten seconds is the first proof that it can never land.
    find: async () => ({ found: null, oldest: 0, newest: f.plan.notAfter + (++asked < 12 ? 10 : 11) }),
    send: async bytes => {
      net.sent.push(bytes)
      throw new Error('sending failed, which proves nothing')
    },
  }
  expect(await follow({ ...f, rail: quiet, id, wait: async ms => void waits.push(ms) })).toMatchObject({ state: 'expired' })
  expect([asked, net.sent.length, new Set(waits).size, waits[0]]).toEqual([12, 3, 1, 1_000])
})

it('a provider must remember from before the lap was written down', async () => {
  for (const [oldest, dies] of [
    [START / 1_000 - 1, true],
    [START / 1_000, false],
  ] as const) {
    books = emptyBooks()
    const f = flight()
    const id = planDigest(f.plan)
    books.write(now, () => ({ type: 'lap', lap: id, plan: f.plan, kind: 'one lap' }))
    books.move(now, id, 'signed', { hash: 'ab', bytes: 'cd' })
    const forgetful: Rail = { ...f.rail, find: async () => ({ found: null, oldest, newest: f.plan.notAfter + 11 }) }
    const end = follow({ ...f, rail: forgetful, id })
    if (dies) expect(await end).toMatchObject({ state: 'expired' })
    else await expect(end).rejects.toThrow('no longer remembers')
  }
})

it('follows only the laps of its own network, and gives up one that was never signed', async () => {
  const f = flight()
  flown(now, { sequence: '7' }, 'open')
  flown(now, { sequence: '8', network: 'mainnet' }, 'open')
  const [real] = books.read().laps.filter(l => l.plan.network === 'mainnet')
  expect((await recover(f)).map(l => [l.plan.sequence, l.state])).toEqual([['7', 'expired']])
  await expect(follow({ ...f, id: real!.id })).rejects.toThrow('this lap belongs to another network')
  expect(books.read().laps.map(l => l.state)).toEqual(['expired', 'reserved'])
})

it('waits a second between two looks when nobody says how to wait', async () => {
  vi.useFakeTimers()
  try {
    const f = flight()
    let asked = 0
    const slow: Rail = { ...f.rail, find: async hash => (++asked === 1 ? { found: null, oldest: 0, newest: 0 } : f.rail.find(hash)) }
    const lap = fly({ ...f, rail: slow, wait: undefined })
    await vi.advanceTimersByTimeAsync(999)
    expect(asked).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect((await lap).state).toBe('reconciled')
  } finally {
    vi.useRealTimers()
  }
})

it('looks at the account after a failed payment too', async () => {
  net.market = 9_000_000n
  const f = flight()
  const leaky: Rail = {
    ...f.rail,
    holdings: async who => ({ ...(await f.rail.holdings(who)), usdc: String(net.landed.size ? net.usdc - 1n : net.usdc) }),
  }
  expect((await fly({ ...f, rail: leaky })).state).toBe('failed')
  expect(books.read().stopped).toBe("the account's dollars changed by -1, and the lap explains 0")
})

it('accepts the highest fee that was offered, and expects nothing back when somebody else is paid', async () => {
  const elsewhere = thief.publicKey()
  const f = flight(rules({ destination: elsewhere }), { plan: { destination: elsewhere } })
  const odd: Rail = {
    ...f.rail,
    holdings: async who => ({
      ...(await f.rail.holdings(who)),
      ...(net.landed.size ? { usdc: String(4n * DOLLAR), spendableXlm: String(20n * DOLLAR - 1_000n) } : {}),
    }),
    find: async hash => {
      const answer = await f.rail.find(hash)
      return { ...answer, found: answer.found && { ...answer.found, feePaid: '1000' } }
    },
  }
  expect((await fly({ ...f, rail: odd })).state).toBe('reconciled')
  expect(books.read().stopped).toBeNull()
})

it('sets nothing aside for good when the signer says no', async () => {
  const f = flight(rules(), { key: thief })
  await expect(fly(f)).rejects.toThrow('does not hold that account')
  expect(books.read().laps.map(l => l.state)).toEqual(['expired'])
  expect(net.sent).toEqual([])
})
