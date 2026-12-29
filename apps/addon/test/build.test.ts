import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { afterAll, expect, it } from 'vitest'

const to = mkdtempSync(join(tmpdir(), 'halley-addon-'))
afterAll(() => rmSync(to, { recursive: true, force: true }))
execFileSync(process.execPath, ['apps/addon/build.ts', to], { stdio: 'ignore' })
const folder = 'apps/addon/dist/halley-addon'
const read = (name: string) => readFileSync(join(folder, name), 'utf8')
const manifest = JSON.parse(read('manifest.json'))

it('may only do what it needs: remember its switch, and ask for one price', () => {
  expect(manifest.permissions).toEqual(['storage'])
  expect(manifest.host_permissions).toEqual(['https://orbitapi-production-374bf4ee.up.railway.app/v1/price'])
  for (const { matches } of manifest.content_scripts) for (const site of matches) expect(site).not.toMatch(/^\*|^https?:\/\/\*\/|all_urls/)
})
it('has every file that it names', () => {
  const named = [...manifest.content_scripts.flatMap((s: { js: string[] }) => s.js), ...Object.values(manifest.icons)]
  for (const file of [...named, manifest.background.service_worker, manifest.action.default_popup])
    expect(readdirSync(folder)).toContain(file)
})
it('talks to nobody but Halley, and only its worker does', () => {
  for (const file of ['page.js', 'bridge.js', 'popup.js']) expect(read(file)).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/)
  expect(read('worker.js').match(/https?:\/\/[^`'"$]+/g)).toEqual(manifest.host_permissions)
})
it('comes as a ZIP with the same files inside', () => {
  const zip = readFileSync(join(to, 'halley-addon.zip'))
  const found: Record<string, Buffer> = {}
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50; ) {
    const [small, name] = [zip.readUInt32LE(at + 18), zip.readUInt16LE(at + 26)]
    const start = at + 30 + name
    found[zip.toString('utf8', at + 30, start)] = inflateRawSync(zip.subarray(start, start + small))
    at = start + small
  }
  expect(Object.keys(found)).toEqual(readdirSync(folder).map(file => `halley-addon/${file}`))
  for (const [file, data] of Object.entries(found)) expect(data.equals(readFileSync(join('apps/addon/dist', file)))).toBe(true)
})
