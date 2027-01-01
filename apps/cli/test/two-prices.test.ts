import { readFile } from 'node:fs/promises'
import { REAL_LOSS, lowerOf, saidBy, stellarNoteOf, worthBy } from '@orbit/sdk'
import { expect, it } from 'vitest'
import { countRules, readRows } from '../src/two-prices.ts'

const OUTSIDE = 'USDC 1.0000000 EURC 1.0672000 XLM 0.1103000'
const euros = { from: 'EURC', to: 'USDC', paid: '2000000000' } as const

it('takes the lower of the two prices, and never goes more than 1% under the one outside', () => {
  expect(lowerOf(1_000n, 1_200n)).toBe(1_000n)
  expect(lowerOf(1_000n, 995n)).toBe(995n)
  // Somebody pushed Stellar's own price down on purpose.
  expect(lowerOf(1_000n, 400n)).toBe(990n)
  expect(worthBy(OUTSIDE, euros, 'EURC 1.0642000 XLM 0.1100000')).toBe(2_128_400_000n)
  expect(worthBy(OUTSIDE, euros, 'EURC 0.2000000 XLM 0.1100000')).toBe(2_113_056_000n)
})

it('uses the price outside alone when nobody traded on Stellar', () => {
  for (const silent of [undefined, null, 'EURC ? XLM 0.1100000', stellarNoteOf({ EURC: null, XLM: null })])
    expect(worthBy(OUTSIDE, euros, silent)).toBe(2_134_400_000n)
  expect(stellarNoteOf({ EURC: 10_642_516n, XLM: 1_085_001n })).toBe('EURC 1.0642516 XLM 0.1085001')
})

it('lets the euros through that are only cheaper on Stellar, and still refuses the loss of 24 December', () => {
  const sold = { ...euros, got: '2120900000' }
  expect(saidBy(OUTSIDE, sold)).toBeGreaterThan(50)
  expect(saidBy(OUTSIDE, sold, 'EURC 1.0642000 XLM 0.1100000')).toBeLessThan(50)
  expect(saidBy(OUTSIDE, REAL_LOSS, 'EURC 1.0672000 XLM 0.1100000')).toBe(518)
})

it('catches the same losses in 9,291 real swaps, and refuses far fewer fair ones', async () => {
  const { week, older } = await readRows()
  expect([week.length, older.length]).toEqual([1_777, 7_514])
  expect(countRules(week, 50)).toEqual([
    { rule: 'the price outside', caught: 12, wrong: 36 },
    { rule: "Stellar's own price", caught: 15, wrong: 41 },
    { rule: 'the lower of the two', caught: 12, wrong: 5 },
  ])
  expect(countRules(older, 50)).toEqual([
    { rule: 'the price outside', caught: 58, wrong: 644 },
    { rule: "Stellar's own price", caught: 105, wrong: 1_356 },
    { rule: 'the lower of the two', caught: 58, wrong: 364 },
  ])
})

it('keeps the marks of 1 January that our pages quote, and no account but ours', async () => {
  const text = await readFile('evidence/swaps/2027-01-01-marks.json', 'utf8')
  const { account, scores } = JSON.parse(text) as { account: string; scores: Record<string, number>[] }
  expect(scores[0]).toMatchObject({ limitBps: 50, judged: 795, rightlyRefused: 8, missed: 1, wronglyRefused: 6, rightlyPassed: 780 })
  expect(new Set(text.match(/\bG[A-Z2-7]{55}\b/g))).toEqual(new Set([account]))
})
