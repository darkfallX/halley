import { expect, it } from 'vitest'
import { type MaySend, mayPay } from '../src/index.ts'

const at = Date.parse('2026-12-26T12:00:00.000Z')
const now = () => at + 5_000
const payout = { from: 'USDC', to: 'EURC', amount: '1000', maxLoss: '0.5' }
const path = [
  { code: 'USDC', issuer: 'GA' },
  { code: 'EURC', issuer: 'GB' },
]
const go = {
  network: 'mainnet',
  answer: 'go',
  why: 'Stellar DEX offers 936.18 EURC.',
  question: { from: 'USDC', to: 'EURC', amount: '1000.0000000', maxLoss: 0.5 },
  place: 'Stellar DEX',
  contract: null,
  path,
  arrives: '936.1800000',
  atLeast: '930.0500000',
  validUntil: new Date(at + 60_000).toISOString(),
}
const saying = (more: object | null) => ({ maySend: async () => (more && { ...go, ...more }) as unknown as MaySend })

it('says yes to a "go", with everything a payment needs', async () => {
  expect(await mayPay(saying({}), payout, now)).toEqual({
    pay: true,
    place: 'Stellar DEX',
    contract: null,
    path,
    arrives: '936.1800000',
    atLeast: '930.0500000',
    why: 'Stellar DEX offers 936.18 EURC.',
  })
  // Without a limit of our own, the usual one counts.
  expect(await mayPay(saying({}), { from: 'USDC', to: 'EURC', amount: '1000' }, now)).toMatchObject({ pay: true })
})
it('names the contract when the best place is not the exchange that a path payment uses', async () => {
  expect(await mayPay(saying({ place: 'A pool', contract: 'CPOOL' }), payout, now)).toMatchObject({ pay: true, contract: 'CPOOL' })
})
it('never takes "wait" or "cannot tell" for a yes, and passes on why', async () => {
  for (const answer of ['wait', 'cannot tell'])
    expect(await mayPay(saying({ answer, why: 'The pool is switched off.' }), payout, now)).toEqual({
      pay: false,
      why: 'The pool is switched off.',
    })
})
it('never takes silence for a yes', async () => {
  const broken = { maySend: () => Promise.reject(new Error('no connection')) }
  expect(await mayPay(broken, payout, now)).toEqual({ pay: false, why: 'Halley did not answer: no connection' })
  const mute = { maySend: () => new Promise<never>(() => {}) }
  expect(await mayPay(mute, payout, now, 20)).toEqual({ pay: false, why: 'Halley did not answer: it took too long' })
})
it('never takes an answer that makes no sense for a yes', async () => {
  for (const more of [
    null,
    { answer: 'GO' },
    { answer: undefined, why: undefined },
    { question: undefined },
    { question: { ...go.question, amount: '100.0000000' } },
    { question: { ...go.question, to: 'XLM' } },
    { place: null },
    { contract: undefined },
    { contract: '' },
    { network: 'testnet' },
    { atLeast: '936.18000001' },
    { arrives: 'Infinity' },
    { atLeast: '9999999999.0000001', arrives: '9999999999.0000000' },
    { path: [] },
    { path: 'USDC > EURC' },
    { path: ['USDC', 'EURC'] },
    { path: [null, null] },
    { path: [path[0], { code: 'DOGE', issuer: 'GC' }] },
    { path: [{ code: 'DOGE', issuer: 'GC' }, path[1]] },
    { path: [path[0], { code: 'EURC', issuer: null }] },
    { question: { ...go.question, maxLoss: 3 } },
    { atLeast: '936.1800001' },
    { atLeast: null },
    { atLeast: '0.0000000' },
    { arrives: null },
    { validUntil: 'soon' },
    { validUntil: '2126-12-26T12:01:00.000Z' },
  ])
    expect(await mayPay(saying(more), payout, now), JSON.stringify(more)).toMatchObject({ pay: false })
})
it('never takes an answer past its time for a yes', async () => {
  expect(await mayPay(saying({}), payout, () => at + 59_999)).toMatchObject({ pay: true })
  expect(await mayPay(saying({}), payout, () => at + 60_000)).toEqual({ pay: false, why: 'that answer is too old' })
})
