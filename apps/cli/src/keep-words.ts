/**
 * Writes down what our contracts answered in the receipts that were signed without it.
 * Run it within a week of a receipt, while Stellar's servers still know. Every answer is held against the ledger's own fingerprint
 * before it is kept, so this file needs no signature. Newer receipts carry the words themselves.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises'
import type { ExperimentReport, Report } from '@orbit/sdk'
import { answerOf, connect } from '@orbit/stellar'
import { oldWords } from './rows.ts'

const names = (await readdir('evidence', { recursive: true })).map(n => n.replaceAll('\\', '/'))
const refusals = new Set<string>()
for (const name of names.filter(n => /(^|\/)(report|experiment)\.json$/.test(n))) {
  const { refusal, checks = [] } = JSON.parse(await readFile(`evidence/${name}`, 'utf8')) as Partial<
    Pick<Report, 'refusal'> & Pick<ExperimentReport, 'checks'>
  >
  if (refusal && !refusal.words) refusals.add(refusal.hash)
  for (const c of checks) if (c.proof === 'recorded refusal' && c.hash && !c.words) refusals.add(c.hash)
}
const kept = names.includes('words.json') ? await oldWords() : {}
const chain = await connect()
for (const hash of refusals) {
  if (kept[hash]) continue
  const words = await chain.words(hash)
  const answer = words && (await answerOf(hash, words))
  if (typeof answer === 'object') kept[hash] = words!
  console.log(`${hash.slice(0, 10)} ${typeof answer === 'object' ? JSON.stringify(answer.answer) : 'nobody knows any more'}`)
}
await writeFile('evidence/words.json', `${JSON.stringify(Object.fromEntries(Object.entries(kept).sort()), null, 2)}\n`)
console.log(`${Object.keys(kept).length} kept in evidence/words.json, for ${refusals.size} refusals`)
