import { readFile, readdir } from 'node:fs/promises'
import type { ExperimentReport, Report } from '@orbit/sdk'
import { scValToNative, xdr } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { oldWords, say, total } from '../src/rows.ts'

const [good, forgotten, wrong] = ['verified', 'forgotten', 'mismatch: Stellar says 12'].map(verdict => ({ what: 'a trade', verdict })) as [
  { what: string; verdict: string },
  { what: string; verdict: string },
  { what: string; verdict: string },
]
afterEach(() => {
  process.exitCode = 0
  vi.restoreAllMocks()
})

it('calls nothing wrong only because Stellar no longer keeps it', () => {
  const said = vi.spyOn(console, 'log').mockImplementation(() => {})
  const end = (...rows: (typeof good)[]) => {
    process.exitCode = 0
    said.mockClear()
    total(rows)
    return [process.exitCode, ...said.mock.calls.map(c => String(c[0]).slice(0, 26))]
  }
  expect(end(good, good)).toEqual([0, '2 of 2 confirmed'])
  expect(end(good, forgotten)).toEqual([0, '1 of 1 confirmed', '1 more cannot be asked for'])
  expect(end(good, forgotten, wrong)).toEqual([1, '1 of 2 confirmed', '1 more cannot be asked for'])
  expect([good, forgotten, wrong].map(say).map(s => s.slice(0, 11))).toEqual(['ok  a trade', '--  a trade', 'NO  a trade'])
})

it('can still show why every refusal in the receipts we ship was one', async () => {
  const words = await oldWords()
  let seen = 0
  for (const name of (await readdir('evidence', { recursive: true })).filter(n => /(^|[\\/])(report|experiment)\.json$/.test(n))) {
    const file = JSON.parse(await readFile(`evidence/${name}`, 'utf8')) as Partial<
      Pick<Report, 'refusal'> & Pick<ExperimentReport, 'checks'>
    >
    const checks = (file.checks ?? []).filter(c => c.proof === 'recorded refusal')
    for (const { hash, code, words: own } of [file.refusal ?? [], checks.map(c => ({ ...c, code: Number(c.found) }))].flat()) {
      const kept = xdr.InvokeHostFunctionSuccessPreImage.fromXDR(own ?? words[hash!] ?? '', 'base64')
      expect([name, scValToNative(kept.returnValue)]).toEqual([name, ['Refused', code]])
      seen++
    }
  }
  expect(seen).toBeGreaterThanOrEqual(27)
})
