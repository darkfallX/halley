/** Loaded before each test file. Switches one mistake on, and writes down which test fails and which places each test comes past. */
import { appendFileSync, readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeEach, vi } from 'vitest'
import type { Line } from './test-ts.ts'

/**
 * A loop that never lets go of the program also stops the time limit of the tests. So the switch itself counts the seconds,
 * with a clock that a test cannot replace.
 */
const NEVER_ENDS = 20_000
const clock = performance.now.bind(performance)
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
let began = clock()
let endless = false
let failed = false
worker.__on = number => {
  if (on === 0) passes.add(number)
  if (number !== on) return false
  endless ||= clock() - began > NEVER_ENDS
  if (endless) throw new Error('this mistake never ends')
  return true
}
beforeEach(context => {
  if (failed) context.skip()
  passes = new Set()
  began = clock()
})
afterEach(({ task }) => {
  const errors = task.result?.errors ?? []
  failed ||= task.result?.state === 'fail' || errors.length > 0
  endless ||= errors.some(e => /timed out in/.test(e.message))
  write({ test: task.fullTestName, failed, endless, passes: [...passes], ...(on === 0 && errors[0] ? { why: errors[0].message } : {}) })
  passes = whileLoading
})
afterAll(() => write({ passes: [...whileLoading] }))
