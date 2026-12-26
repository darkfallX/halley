import { expect, it } from 'vitest'
import { lapsText } from '../src/laps.ts'

const day = (d: number) => ({ ledger: d, at: `2026-12-${d}T06:38:25.000Z` })
const count = { network: 'testnet', guard: 'G', countedAt: '', from: day(19), to: day(26), everyLap: true, questions: 15, late: [] }
const missing = { account: 'GA6F', tx: '7de8', ledger: 1, at: '2026-12-25T03:02:59Z', paid: '10000000', got: '9965720' }

it('never leaves out a dollar that did not come home, and says so plainly when it cannot look or see far enough back', () => {
  const text = lapsText(
    { ...count, left: 414, home: 413, onTheWay: 0, away: [{ ...missing, holds: '9965720', why: 'Our own fault' }] },
    'X',
  )
  expect(text).toContain('414 test dollars left, 413 came home, 1 did not come home.')
  expect(text).toContain('transaction 7de8')
  expect(text).toContain('account     GA6F')
  expect(text).toContain('Its account holds 0.9965720 test euros now. Our own fault.')
  expect(text).toContain('every lap since its contracts were made')

  const blind = lapsText({ ...count, everyLap: false, left: 1, home: 0, onTheWay: 0, away: [{ ...missing, holds: null }] }, 'X')
  expect(blind).toContain('We could not see what its account holds now.')
  expect(blind).toContain("Stellar's server has forgotten everything before that.")
})
