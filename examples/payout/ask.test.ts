import type { SavedCapacity } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { mayPay } from './ask.ts'

const at = '2026-12-24T12:00:00.000Z'
const now = () => Date.parse(at) + 5_000
type Way = { id: string; verdict: 'pass' | 'fail' | 'unknown'; returned?: string; why?: string; most?: string }
/** Only the parts of an answer that the example reads. */
const answering = (best: string | null, ways: Way[], when = at) => ({
  capacity: async () =>
    ({
      report: {
        at: when,
        best,
        problems: [],
        candidates: ways.map(w => ({
          id: w.id,
          name: w.id,
          largestPassing: w.most ?? null,
          asked: { verdict: w.verdict, returned: w.returned ?? null, lossBps: 40, why: w.why ?? null },
        })),
      },
    }) as unknown as SavedCapacity,
})
const payout = { from: 'USDC', to: 'EURC', amount: '2500' }

it('says yes only for the amount that was asked, and through the best place', async () => {
  const halley = answering('dex', [
    { id: 'dex', verdict: 'pass', returned: '21500000000' },
    { id: 'pool', verdict: 'fail', why: 'too small' },
  ])
  expect(await mayPay(halley, payout, now)).toMatchObject({ pay: true, through: 'dex', expect: '2150.0000000', loss: '0.40% below' })
})
it('says how much could go when the amount is too large', async () => {
  const halley = answering(null, [
    { id: 'dex', verdict: 'fail', why: 'it would lose 9%', most: '2290000000' },
    { id: 'pool', verdict: 'fail', most: '10000000' },
  ])
  expect(await mayPay(halley, payout, now)).toEqual({
    pay: false,
    next: 'send less',
    most: '229.0000000',
    why: 'dex: it would lose 9%; pool: not possible',
  })
})
it('never takes silence, an old answer or an unknown for a yes', async () => {
  const silent = { capacity: () => Promise.reject(new Error('no connection')) }
  expect(await mayPay(silent, payout, now)).toMatchObject({ pay: false, next: 'wait' })
  const old = answering('dex', [{ id: 'dex', verdict: 'pass', returned: '1' }], '2026-12-24T11:50:00.000Z')
  expect(await mayPay(old, payout, now)).toMatchObject({ pay: false, next: 'wait', why: 'the answer is too old' })
  const unknown = answering(null, [
    { id: 'dex', verdict: 'unknown' },
    { id: 'pool', verdict: 'fail' },
  ])
  expect(await mayPay(unknown, payout, now)).toMatchObject({ pay: false, next: 'wait' })
  expect(await mayPay(answering(null, []), payout, now)).toMatchObject({ pay: false, next: 'wait' })
})
it('gives up only when every place said no at any size', async () => {
  expect(await mayPay(answering(null, [{ id: 'dex', verdict: 'fail' }]), payout, now)).toMatchObject({ pay: false, next: 'do not send' })
})
