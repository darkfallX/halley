import { describe, expect, it } from 'vitest'
import {
  STEP_NEXT,
  type StepState,
  canMoveRun,
  canMoveStep,
  canonical,
  constantProductIn,
  constantProductOut,
  digest,
  formatUnits,
  lapResult,
  mulDivCeil,
  mulDivFloor,
  parseAtoms,
  parseUnits,
  sha256,
} from '../src/index.ts'

const u = (n: string) => parseUnits(n, 7)
type Three = [bigint, bigint, bigint]

describe('amounts', () => {
  it('matches every value in the fixed test case', () => {
    const rows: [string, string, string][] = [
      ['1', '0.9969900', '0.9969990'],
      ['100', '99.6006981', '99.6900609'],
      ['1000', '987.1580343', '996.0069810'],
      ['10000', '9066.1089388', '9871.5803439'],
      ['100000', '49924.8873309', '90661.0893880'],
      ['1000000', '90884.2297174', '499248.8733099'],
    ]
    for (const [amount, a, b] of rows) {
      expect(formatUnits(constantProductOut(u(amount), u('100000'), u('100000')), 7)).toBe(a)
      expect(formatUnits(constantProductOut(u(amount), u('1000000'), u('1000000')), 7)).toBe(b)
    }
  })
  it('refuses anything that is not an exact amount', () => {
    for (const bad of ['-1', '01', '1.0', '1e3', '', ' 1', '0x1', '9'.repeat(39)]) expect(() => parseAtoms(bad)).toThrow(RangeError)
    for (const bad of ['1.00000001', '.5', '1.', '-1', '1,000']) expect(() => u(bad)).toThrow(RangeError)
    expect(u('1.5')).toBe(15_000_000n)
  })
  it('takes the largest number a contract can hold, and not one more', () => {
    const largest = (1n << 127n) - 1n
    expect(parseAtoms(String(largest))).toBe(largest)
    expect(() => parseAtoms(String(largest + 1n))).toThrow('larger than i128')
    expect(parseAtoms('0')).toBe(0n)
    for (const [atoms, decimals, text] of [
      [5n, 0, '5'],
      [0n, 7, '0.0000000'],
      [-1n, 7, '-0.0000001'],
      [123n, 2, '1.23'],
    ] as const)
      expect(formatUnits(atoms, decimals)).toBe(text)
  })
  it('never works with an amount below zero, or a divisor of zero', () => {
    for (const work of [mulDivFloor, mulDivCeil]) {
      for (const bad of [
        [-1n, 1n, 1n],
        [1n, -1n, 1n],
        [1n, 1n, 0n],
        [1n, 1n, -1n],
      ] as Three[])
        expect(() => work(...bad)).toThrow('must be positive')
      expect([work(0n, 5n, 1n), work(5n, 0n, 1n), work(6n, 1n, 3n)]).toEqual([0n, 0n, 2n])
    }
    expect([mulDivFloor(7n, 1n, 3n), mulDivCeil(7n, 1n, 3n)]).toEqual([2n, 3n])
  })
  it('asks a pool only what it can answer', () => {
    for (const bad of [
      [0n, 9n, 9n],
      [9n, 0n, 9n],
      [9n, 9n, 0n],
      [-1n, 9n, 9n],
    ] as Three[])
      expect(() => constantProductOut(...bad)).toThrow('must be positive')
    for (const fee of [-1n, 10_000n]) expect(() => constantProductOut(9n, 9n, 9n, fee)).toThrow('below 100%')
    expect(constantProductOut(1n, 1n, 2n, 0n)).toBe(1n)
    expect(constantProductOut(10_000n, 1n, 100n, 9_999n)).toBe(50n)
    // All of the pool can never be bought, and the last unit but one can.
    for (const bad of [
      [0n, 9n, 9n],
      [1n, 0n, 9n],
      [9n, 9n, 9n],
      [10n, 9n, 9n],
    ] as Three[])
      expect(() => constantProductIn(...bad)).toThrow('cannot pay that')
    expect(constantProductIn(8n, 9n, 9n, 0n)).toBe(72n)
    expect(constantProductIn(1n, 1n, 2n, 0n)).toBe(1n)
  })
  it('asks for the smallest payment that is enough', () => {
    const wanted = 9_969_900n
    const pay = constantProductIn(wanted, u('100000'), u('100000'))
    expect(constantProductOut(pay, u('100000'), u('100000'))).toBeGreaterThanOrEqual(wanted)
    expect(constantProductOut(pay - 1n, u('100000'), u('100000'))).toBeLessThan(wanted)
  })
  it('rounds what is owed up and reports losses honestly', () => {
    expect(mulDivCeil(1n, 1n, 3n)).toBe(1n)
    expect(lapResult(u('1'), u('0.9939980'))).toEqual({ principalDelta: -60_020n, returnBps: 9_939n })
    expect(formatUnits(-60_020n, 7)).toBe('-0.0060020')
  })
})

describe('digests', () => {
  it('ignores key order and separates domains', () => {
    expect(canonical({ b: 1, a: ['x', null] })).toBe('{"a":["x",null],"b":1}')
    expect(digest('plan', { a: 1, b: 2 })).toBe(digest('plan', { b: 2, a: 1 }))
    expect(digest('plan', { a: 1 })).not.toBe(digest('policy', { a: 1 }))
  })
  it('writes every plain value in one way', () => {
    expect(canonical({ yes: true, no: null, n: -0, list: [1, 'a'], in: { z: 1, a: 2 } })).toBe(
      '{"in":{"a":2,"z":1},"list":[1,"a"],"n":0,"no":null,"yes":true}',
    )
    expect([canonical(-1), canonical(0), canonical(-0)]).toEqual(['-1', '0', '0'])
    expect(canonical('"')).toBe('"\\""')
    // Fixed for good: these texts are signed into receipts.
    expect(digest('plan', { a: 1 })).toBe(sha256('orbit/v1/plan\n{"a":1}'))
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })
  it('refuses values that could print two ways', () => {
    for (const bad of [0.1, NaN, undefined, 1n, new Date(), { a: undefined }]) expect(() => canonical(bad)).toThrow(TypeError)
  })
})

describe('states', () => {
  it('never lets an unknown submission be sent again', () => {
    expect(canMoveStep('UNKNOWN_SUBMISSION', 'SUBMITTED')).toBe(false)
    expect(canMoveStep('UNKNOWN_SUBMISSION', 'CONFIRMED')).toBe(true)
    expect(canMoveRun('COMPLETED', 'RUNNING')).toBe(false)
  })
  it('lets a step ask again only until our guard has allowed it', () => {
    expect((Object.keys(STEP_NEXT) as StepState[]).filter(from => canMoveStep(from, 'OBSERVED'))).toEqual(['PENDING', 'QUOTED'])
  })
})
