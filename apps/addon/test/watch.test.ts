import { readFileSync } from 'node:fs'
import { type PriceNow, raiseMinimum, swapInside } from '@orbit/sdk'
import { describe, expect, it, vi } from 'vitest'
import { SAMPLE } from '../../web/src/lib/sample.ts'
import { words } from '../src/notice.ts'
import { CANCELLED, type Help, type Said, watch } from '../src/watch.ts'

/** The price at the time of the real swap: its 383.81 euros were worth 409.63 dollars. */
const price = (): PriceNow => ({
  note: 'USDC 1.0000000 EURC 1.0672559 XLM ?',
  tx: '0'.repeat(64),
  at: new Date().toISOString(),
  validUntil: new Date(Date.now() + 180_000).toISOString(),
})
const ask = (payment = SAMPLE) => ({
  source: 'FREIGHTER_EXTERNAL_MSG_REQUEST',
  messageId: 7.5,
  type: 'SUBMIT_TRANSACTION',
  transactionXdr: payment,
  networkPassphrase: 'Test SDF Network ; September 2015',
})
/** A page with a wallet that only listens. */
function site(help: Partial<Help> = {}, patience?: number) {
  const got: any[][] = []
  const said: Said[] = []
  const asked: Said[] = []
  const page = { postMessage: (...all: any[]) => void got.push(all) }
  const wanted = vi.fn(help.price ?? (async () => price()))
  const ask = async (s: Said) => asked.push(s) > 0
  watch(page, { said: s => void said.push(s), ask, ...help, price: wanted }, patience)
  return { page, got, said, asked, wanted, arrived: () => vi.waitFor(() => expect(got).toHaveLength(1)) }
}

describe('a swap on its way to the wallet', () => {
  it('gets a fair minimum, and nothing else in the message changes', async () => {
    const s = site()
    s.page.postMessage(ask(), 'https://a.site')
    expect(s.got).toHaveLength(0)
    await s.arrived()
    const [[message, origin]] = s.got as [[ReturnType<typeof ask>, string]]
    expect(origin).toBe('https://a.site')
    expect({ ...message, transactionXdr: SAMPLE }).toEqual(ask())
    expect(message.transactionXdr).toBe(raiseMinimum(SAMPLE, '4075785794'))
    expect(swapInside(message.transactionXdr)).toEqual({ ...swapInside(SAMPLE), minimum: '4075785794' })
    expect(s.said).toMatchObject([{ answer: 'raised', minimum: '4075785794', fair: '4096267130' }])
  })
  it('is found in a message to LOBSTR too', async () => {
    const s = site()
    s.page.postMessage({ source: 'LOBSTR_EXTERNAL_MSG_REQUEST', type: 'SIGN', signType: 'transaction', dataToSign: SAMPLE })
    await s.arrived()
    expect(swapInside(s.got[0]![0].dataToSign).minimum).toBe('4075785794')
  })
  it('counts as it was when the site posted it', async () => {
    const s = site()
    const message = ask()
    s.page.postMessage(message)
    message.transactionXdr = 'changed'
    message.messageId = 0
    await s.arrived()
    expect(s.got[0]![0].messageId).toBe(7.5)
    expect(swapInside(s.got[0]![0].transactionXdr).minimum).toBe('4075785794')
  })
  it('that is fair already goes on as the very same text', async () => {
    const fair = raiseMinimum(SAMPLE, '4090000000')
    const s = site()
    s.page.postMessage(ask(fair))
    await s.arrived()
    expect(s.got[0]![0]).toEqual(ask(fair))
    expect(s.said[0]!.answer).toBe('fair already')
  })
})

describe('a swap that Halley cannot protect waits for the user', () => {
  const NO_PRICE: Record<string, [price: Help['price'], patience?: number]> = {
    'there is no price': [async () => null],
    'the price fails': [() => Promise.reject(new Error('no internet'))],
    'the price never comes': [() => new Promise(() => {}), 20],
    'the price is too old': [async () => ({ ...price(), validUntil: '2026-12-24T00:00:00Z' })],
    'the price makes no sense': [async () => ({}) as PriceNow],
  }
  for (const [when, [noPrice, patience]] of Object.entries(NO_PRICE)) {
    it(`when ${when}: nothing reaches the wallet before the choice`, async () => {
      let choose = (_: boolean) => {}
      const asked = vi.fn((_: Said) => new Promise<boolean>(done => (choose = done)))
      const s = site({ price: noPrice, ask: asked }, patience)
      s.page.postMessage(ask(), '*')
      await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce())
      await new Promise(done => setTimeout(done, 30))
      expect(s.got).toEqual([])
      expect(asked.mock.calls[0]![0].answer).toBe('cannot tell')
      choose(true)
      await s.arrived()
      expect(s.got).toEqual([[ask(), '*']])
      expect(s.said).toEqual([])
    })
  }
  it('and after Cancel the wallet gets nothing, and the site hears a no', async () => {
    const s = site({ price: async () => null, ask: async () => false })
    s.page.postMessage(ask(), 'https://a.site')
    await s.arrived()
    const [[answer, origin]] = s.got as [[any, string]]
    expect(origin).toBe('https://a.site')
    expect(answer).toMatchObject({ source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId: 7.5, apiError: { code: -4, message: CANCELLED } })
    expect(JSON.stringify(answer)).not.toContain(SAMPLE.slice(0, 40))
  })
  it('and LOBSTR says no in its own way', async () => {
    const s = site({ price: async () => null, ask: async () => false })
    s.page.postMessage({ source: 'LOBSTR_EXTERNAL_MSG_REQUEST', messageId: 3, signType: 'transaction', dataToSign: SAMPLE })
    await s.arrived()
    expect(s.got[0]![0]).toMatchObject({ source: 'LOBSTR_EXTERNAL_MSG_RESPONSE', messagedId: 3, error: CANCELLED })
  })
  it('and when nobody can be asked, it is cancelled', async () => {
    const s = site({ price: async () => null, ask: () => Promise.reject(new Error('no room')) })
    s.page.postMessage(ask())
    await s.arrived()
    expect(s.got[0]![0].source).toBe('FREIGHTER_EXTERNAL_MSG_RESPONSE')
  })
})

it('a swap keeps its fair minimum when the notice breaks', async () => {
  const s = site({
    said: () => {
      throw new Error('no room')
    },
  })
  s.page.postMessage(ask())
  await s.arrived()
  expect(swapInside(s.got[0]![0].transactionXdr).minimum).toBe('4075785794')
})
it('a swap that the user wants left alone goes on as the site wrote it, and nothing is said', async () => {
  const s = site({ price: async () => 'leave it' })
  s.page.postMessage(ask(), '*')
  await s.arrived()
  expect(s.got).toEqual([[ask(), '*']])
  expect([...s.said, ...s.asked]).toEqual([])
})

describe('every other message goes on in the same moment', () => {
  const signed = JSON.parse(readFileSync('evidence/swaps/2026-12-24.json', 'utf8')).transaction.envelope_xdr as string
  for (const [what, message] of Object.entries({
    'a question to the wallet': { source: 'FREIGHTER_EXTERNAL_MSG_REQUEST', type: 'REQUEST_ACCESS', messageId: 1 },
    'a payment that is no swap': ask('AAAAAgAAAAA='),
    'text that is no payment': ask('hello'),
    'a payment that somebody signed': ask(signed),
    'a message to be signed': { source: 'LOBSTR_EXTERNAL_MSG_REQUEST', type: 'SIGN', signType: 'message', dataToSign: 'I agree' },
    'a swap that is not for a wallet': { ...ask(), source: 'my-own-site' },
    "the browser's own words": { ...ask(), source: 'constructor' },
    'plain text': 'ping',
    nothing: null,
    'a number': 4,
  }))
    it(what, () => {
      const s = site()
      s.page.postMessage(message, '*')
      expect(s.got).toEqual([[message, '*']])
      expect(s.got[0]![0]).toBe(message)
      expect(s.wanted).not.toHaveBeenCalled()
    })
})

describe('the notice', () => {
  const said = async (help: Partial<Help> = {}, payment = SAMPLE) => {
    const s = site(help)
    s.page.postMessage(ask(payment))
    await s.arrived()
    return words([...s.said, ...s.asked][0]!)
  }
  it('says what could be lost, what the money is worth and what the site accepts', async () => {
    expect(await said()).toEqual({
      title: '407.58 USDC, or nothing.',
      facts: [
        ['383.81 EURC now', '409.63 USDC'],
        ['The site accepts', '387.19 USDC'],
        ['You could lose', '22.44 USDC'],
      ],
      more: '0.5% is left for small moves. If Stellar cancels, your money stays, less a tiny network fee. The site may only say that it failed.',
    })
  })
  it('says when it could not check', async () => {
    expect(await said({ price: async () => null })).toEqual({
      title: "We couldn't check this price",
      about: 'There is no fresh price right now.',
      facts: [['The site accepts', '387.19 USDC']],
      more: 'Your wallet waits. If you continue, Halley does not protect this swap.',
    })
  })
  it('has nothing to say about a payment that is no swap', () => {
    expect(words({ answer: 'cannot tell', why: '', swap: null, minimum: null, fair: null })).toBeNull()
  })
})
