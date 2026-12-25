import { describe, expect, it } from 'vitest'
import {
  STEP_NEXT,
  type StepState,
  canMoveRun,
  canMoveStep,
  canonical,
  constantProductOut,
  digest,
  formatUnits,
  lapResult,
  mulDivCeil,
  parseAtoms,
  parseUnits,
} from '../src/index.ts'

const u = (n: string) => parseUnits(n, 7)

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
