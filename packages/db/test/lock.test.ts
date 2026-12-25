import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { beganAt, claim } from '../src/lock.ts'

let home: string
let folder: string
beforeEach(() => void (folder = join((home = mkdtempSync(join(tmpdir(), 'halley-'))), 'db')))
afterEach(() => rmSync(home, { recursive: true }))

it('refuses a database that another program has open', () => {
  writeFileSync(`${folder}.lock`, String(process.ppid))
  expect(() => claim(folder)).toThrow('already running')
})
it.runIf(process.platform === 'linux')('is not fooled when a new container gives the old number to something else', () => {
  expect(Number(beganAt(process.ppid))).toBeGreaterThan(0)
  writeFileSync(`${folder}.lock`, `${process.ppid} ${beganAt(process.ppid)}`)
  expect(() => claim(folder)).toThrow('already running')
  writeFileSync(`${folder}.lock`, `${process.ppid} 1`)
  claim(folder)()
})
it('takes over from a program that was killed, and lets go when it is done', () => {
  writeFileSync(`${folder}.lock`, '999999999')
  const letGo = claim(folder)
  expect(existsSync(`${folder}.lock`)).toBe(true)
  letGo()
  expect(existsSync(`${folder}.lock`)).toBe(false)
})
