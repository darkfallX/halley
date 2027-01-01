/** Runs inside the wallet's own test folder, with its own helpers. See wallet.sh. */
import { mkdirSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import path from 'node:path'
import { type BrowserContext, type Page, chromium } from '@playwright/test'
import { Account, Address, Asset, Contract, Networks, Operation, TransactionBuilder, nativeToScVal, xdr } from 'stellar-sdk'
import { openSignTransactionPopup } from './helpers/dAppSessionHelper'
import { loginToTestAccount } from './helpers/login'
import { test as base, expect } from './test-fixtures'

const ADDON = process.env.HALLEY_ADDON!
const WALLET = path.join(__dirname, '../build')
const PORT = 9797

const SIGNER = 'GDF32CQINROD3E2LMCGZUDVMWTXCJFR5SBYVRJ7WAAIAS3P7DCVWZEFY'
const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5')
const EURC = new Asset('EURC', 'GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO')
const SOROSWAP = 'CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD'
/** The real swap of 24 December 2026, with test coins, and the price of that moment. */
const PAID = '3838130228'
const ASKED = '3871851606'
const FAIR = '4075785794'

/** Halley's answer, from this test. */
let priceIsThere = true
let asked = 0
let halley: Server
const test = base.extend<{ addonId: string }>({
  // Two add-ons in one browser: the wallet, and ours.
  context: async ({ viewportSize: _ }, use) => {
    const both = `${WALLET},${ADDON}`
    const context = await chromium.launchPersistentContext('', {
      headless: false,
      args: ['--headless=new', `--disable-extensions-except=${both}`, `--load-extension=${both}`],
      colorScheme: 'dark',
    })
    await context.addInitScript(() => {
      ;(window as unknown as { IS_PLAYWRIGHT?: string }).IS_PLAYWRIGHT = 'true'
    })
    await use(context)
    await context.close()
  },
  extensionId: async ({ context }, use) => use(await idOf(context, url => !url.endsWith('/worker.js'))),
  addonId: async ({ context }, use) => use(await idOf(context, url => url.endsWith('/worker.js'))),
})
async function idOf(context: BrowserContext, is: (url: string) => boolean) {
  await expect.poll(() => context.serviceWorkers().some(w => is(w.url())), { timeout: 20_000 }).toBe(true)
  return context
    .serviceWorkers()
    .find(w => is(w.url()))!
    .url()
    .split('/')[2]!
}
test.beforeAll(async () => {
  halley = createServer((_, answer) => {
    asked++
    if (!priceIsThere) return void answer.writeHead(503).end()
    const now = Date.now()
    answer.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        note: 'USDC 1.0000000 EURC 1.0672559 XLM ?',
        tx: '0'.repeat(64),
        at: new Date(now).toISOString(),
        validUntil: new Date(now + 180_000).toISOString(),
      }),
    )
  })
  await new Promise<void>(done => halley.listen(PORT, '127.0.0.1', done))
})
test.afterAll(() => void halley.close())
test.beforeEach(() => {
  priceIsThere = true
  asked = 0
})
test.slow()

const build = (operation: xdr.Operation) =>
  new TransactionBuilder(new Account(SIGNER, '0'), { fee: '1000', networkPassphrase: Networks.TESTNET })
    .addOperation(operation)
    .setTimeout(0)
    .build()
    .toXDR()
const onTheExchange = () =>
  build(
    Operation.pathPaymentStrictSend({
      sendAsset: EURC,
      sendAmount: '383.8130228',
      destination: SIGNER,
      destAsset: USDC,
      destMin: '387.1851606',
      path: [],
    }),
  )
const atSoroswap = () => {
  const i128 = (value: string) => nativeToScVal(BigInt(value), { type: 'i128' })
  const at = (id: string) => new Address(id).toScVal()
  const way = xdr.ScVal.scvVec([at(EURC.contractId(Networks.TESTNET)), at(USDC.contractId(Networks.TESTNET))])
  return build(
    new Contract(SOROSWAP).call(
      'swap_exact_tokens_for_tokens',
      i128(PAID),
      i128(ASKED),
      way,
      at(SIGNER),
      nativeToScVal(1n, { type: 'u64' }),
    ),
  )
}

const site = (context: BrowserContext) => context.pages().find((p: Page) => p.url().includes('playground/signTransaction'))!
/** What the wallet gave back to the site, as plain text. */
async function signedBy(context: BrowserContext, popup: Page) {
  await popup.getByRole('button', { name: /^Confirm/ }).click()
  const result = site(context).locator('#result-signTx')
  await expect(result).toHaveClass(/success/, { timeout: 15_000 })
  const envelope = xdr.TransactionEnvelope.fromXDR((await result.innerText()).trim(), 'base64')
  const text = JSON.stringify(envelope.toJSON(), (_, value) => (typeof value === 'bigint' ? `${value}` : value))
  expect(text).toContain('"signatures":[{')
  return text
}

for (const [place, swap, name] of [
  ["Stellar's own exchange", onTheExchange, 'exchange'],
  ['Soroswap', atSoroswap, 'soroswap'],
] as const)
  test(`the wallet signs the fair minimum, at ${place}`, async ({ page, extensionId, context }) => {
    await loginToTestAccount({ page, extensionId, context })
    const popup = await openSignTransactionPopup({ page, xdr: swap() })
    await expect(site(context).locator('halley-notice')).toHaveCount(1)
    mkdirSync('shots', { recursive: true })
    await site(context).screenshot({ path: `shots/addon-${name}.png` })
    const signed = await signedBy(context, popup)
    expect(signed).toContain(PAID)
    expect(signed).toContain(FAIR)
    expect(signed).not.toContain(ASKED)
  })

/** Opens the swap without a price, and comes back once Halley asks. Its Cancel button has the keyboard then. */
async function askedAbout(context: BrowserContext, page: Page) {
  const opening = openSignTransactionPopup({ page, xdr: onTheExchange() }).catch(() => null)
  const focused = async () => site(context)?.evaluate(() => document.activeElement?.localName)
  await expect.poll(focused, { timeout: 40_000 }).toBe('halley-notice')
  expect(asked).toBeGreaterThan(0)
  // The wallet has heard nothing yet.
  await site(context).waitForTimeout(1_500)
  expect(context.pages().filter(p => p.url().includes('sign-transaction'))).toHaveLength(0)
  return { opening } // in an object, or it would be waited for here
}
test('without a price the swap waits, and goes on when the user says so', async ({ page, extensionId, context }) => {
  priceIsThere = false
  await loginToTestAccount({ page, extensionId, context })
  const { opening } = await askedAbout(context, page)
  await site(context).screenshot({ path: 'shots/addon-asks.png' })
  await site(context).keyboard.press('Tab')
  await site(context).keyboard.press('Enter')
  const popup = (await opening)!
  await expect(popup).toHaveURL(/sign-transaction/)
  expect(await signedBy(context, popup)).toContain(ASKED)
})
test('without a price the user can cancel, and the wallet never opens', async ({ page, extensionId, context }) => {
  priceIsThere = false
  await loginToTestAccount({ page, extensionId, context })
  await askedAbout(context, page)
  await site(context).keyboard.press('Enter')
  await expect(site(context).locator('#result-signTx')).toContainText('You cancelled this swap')
  await expect(site(context).locator('halley-notice')).toHaveCount(0)
  expect(context.pages().filter(p => p.url().includes('sign-transaction'))).toHaveLength(0)
})

test('the wallet signs what the site asked for when the add-on is off', async ({ page, extensionId, addonId, context }) => {
  await loginToTestAccount({ page, extensionId, context })
  const own = await context.newPage()
  await own.goto(`chrome-extension://${addonId}/popup.html`)
  await own.getByRole('button', { name: 'Switch it off' }).click()
  await expect(own.locator('#state')).toHaveText('Off')
  const before = asked
  const popup = await openSignTransactionPopup({ page, xdr: onTheExchange() })
  await expect(site(context).locator('halley-notice')).toHaveCount(0)
  expect(await signedBy(context, popup)).toContain(ASKED)
  expect(asked).toBe(before)
})

test('a payment that is no swap goes on without a word', async ({ page, extensionId, context }) => {
  await loginToTestAccount({ page, extensionId, context })
  const plain = Operation.payment({ destination: SIGNER, asset: Asset.native(), amount: '1.2345678' })
  const popup = await openSignTransactionPopup({ page, xdr: build(plain) })
  await expect(site(context).locator('halley-notice')).toHaveCount(0)
  expect(await signedBy(context, popup)).toContain('12345678')
})
