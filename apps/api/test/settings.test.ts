import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { expect, it } from 'vitest'
import { readSettings } from '../src/settings.ts'

it('needs no settings, and the example file holds exactly the defaults', async () => {
  const example = parseEnv(await readFile('.env.example', 'utf8'))
  expect(readSettings(example)).toEqual(readSettings({}))
  expect(readSettings({})).toEqual({
    host: '127.0.0.1',
    port: 8787,
    everyMinutes: 5,
    orbitMinutes: 60,
    watchSeconds: 60,
    backUpHours: 6,
    readyAccounts: 3,
    readyCopies: 2,
    trustProxy: false,
    visitorHeader: null,
    localAlerts: false,
    commit: null,
  })
  const used = [...(await readFile('apps/api/src/settings.ts', 'utf8')).matchAll(/(?:env\.|number\('|flag\(')([A-Z_]+)/g)].map(m => m[1])
  expect(Object.keys(example).sort()).toEqual([...new Set(used)].sort())
})
it('takes the commit from the host, and only a real one', () => {
  const sha = 'a1'.repeat(20)
  expect(readSettings({ RAILWAY_GIT_COMMIT_SHA: sha }).commit).toBe(sha)
  expect(readSettings({ RAILWAY_GIT_COMMIT_SHA: `${sha}<b>` }).commit).toBeNull()
})
it('turns parts off with a zero', () => {
  expect(
    readSettings({
      LAP_EVERY_MINUTES: '0',
      ORBIT_EVERY_MINUTES: '0',
      WATCH_EVERY_SECONDS: '0',
      BACKUP_EVERY_HOURS: '0',
      READY_COPIES: '0',
    }),
  ).toMatchObject({
    everyMinutes: null,
    orbitMinutes: null,
    watchSeconds: null,
    backUpHours: null,
    readyCopies: 0,
  })
})
it('will not start on a setting that is wrong or unsafe', () => {
  expect(() => readSettings({ PORT: 'http' })).toThrow('PORT must be a whole number')
  expect(() => readSettings({ PORT: '70000' })).toThrow('PORT')
  expect(() => readSettings({ LAP_EVERY_MINUTES: '-1' })).toThrow('LAP_EVERY_MINUTES')
  expect(() => readSettings({ VISITOR_HEADER: 'x real ip' })).toThrow('VISITOR_HEADER must be the name of a header')
  expect(() => readSettings({ TRUST_PROXY: 'yes' })).toThrow('TRUST_PROXY must be 0 or 1')
  for (const host of ['0.0.0.0', '::', '192.168.1.4'])
    expect(() => readSettings({ LOCAL_ALERTS: '1', HOST: host })).toThrow('only for a server that listens on this computer')
  expect(readSettings({ LOCAL_ALERTS: '1' }).localAlerts).toBe(true)
})
