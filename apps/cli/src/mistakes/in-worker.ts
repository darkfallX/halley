/** Loaded before each test file. Switches one mistake on, and writes down which test fails and which places each test comes past. */
import { appendFileSync, readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeEach, vi } from 'vitest'
import type { Line } from './test-ts.ts'

const NEVER_ENDS = 5_000_000
const worker = globalThis as typeof globalThis & { __on: (n: number) => boolean; planted?: { batch: number; turn: number } }
const folder = process.env.PLANTED_FOLDER!
const { batch, turns } = JSON.parse(readFileSync(`${folder}/queue.json`, 'utf8')) as { batch: number; turns: number[] }
if (worker.planted?.batch !== batch) worker.planted = { batch, turn: 0 }
const on = turns[worker.planted!.turn++]!
vi.resetModules() // our own files are loaded again, the libraries are not
vi.unstubAllGlobals()

const write = (line: Omit<Line, 'on'>) => appendFileSync(`${folder}/lines`, `${JSON.stringify({ on, ...line })}\n`)
const whileLoading = new Set<number>()
let passes = whileLoading
let times = 0
let failed = false
worker.__on = number => {
  if (on === 0) passes.add(number)
  if (number !== on) return false
  if (++times > NEVER_ENDS) throw new Error('this mistake never ends')
  return true
}
beforeEach(context => {
  if (failed) context.skip()
  passes = new Set()
})
afterEach(({ task }) => {
  const errors = task.result?.errors ?? []
  failed ||= task.result?.state === 'fail' || errors.length > 0
  const endless = times > NEVER_ENDS || errors.some(e => /timed out in/.test(e.message))
  write({ test: task.fullTestName, failed, endless, passes: [...passes], ...(on === 0 && errors[0] ? { why: errors[0].message } : {}) })
  passes = whileLoading
})
afterAll(() => write({ passes: [...whileLoading] }))
