import { describe, expect, it } from 'vitest'
import { MOST_KB, weightFault, isExpected } from '../check/judge.ts'

describe('what the page checks let pass', () => {
  it('a front page that is light enough', () => {
    expect(weightFault([{ kb: 140 }, { kb: MOST_KB }])).toBeNull()
    expect(weightFault([{ kb: 140 }, { kb: MOST_KB + 1 }])).toContain(`${MOST_KB + 1} KB`)
  })
  it('never a page that did not come to life', () => {
    expect(weightFault([{}, {}])).toContain('2 of 2')
    expect(weightFault([{ kb: 140 }, {}])).toContain('1 of 2')
  })
  it('only the two 404 answers that are right', () => {
    const said = (what: string, path: string) => `Failed to load resource: the server responded with a status of ${what} http://here${path}`
    expect(isExpected(said('404 (Not Found)', '/nowhere'), undefined)).toBe(true)
    expect(isExpected(said('404 (Not Found)', '/v1/experiments/one'), 'one')).toBe(true)
    expect(isExpected(said('404 (Not Found)', '/v1/experiments/two'), 'one')).toBe(false)
    expect(isExpected(said('404 (Not Found)', '/v1/experiments/'), undefined)).toBe(false)
    expect(isExpected(said('500 (Internal Server Error)', '/v1/experiments/one'), 'one')).toBe(false)
    expect(isExpected(said('404 (Not Found)', '/card.jpg'), 'one')).toBe(false)
  })
})
