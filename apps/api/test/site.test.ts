import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { verifyBundle } from '@orbit/evidence'
import { Recorded } from '../src/recorded.ts'
import { siteRoutes } from '../src/site.ts'

let folder: string
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'halley-site-'))
  await mkdir(join(folder, 'assets'))
  await writeFile(join(folder, 'index.html'), '<!doctype html><title>Halley</title>')
  await writeFile(join(folder, 'assets', 'app-1.js'), '1')
})
afterAll(() => rm(folder, { recursive: true }))

it('serves the page with a policy that only lets it talk to us and the public records', async () => {
  const app = Fastify()
  expect(await siteRoutes(app, folder)).toBe(true)
  const page = await app.inject('/')
  expect(page.statusCode).toBe(200)
  expect(page.headers['content-security-policy']).toContain(
    "connect-src 'self' https://horizon-testnet.stellar.org https://rpc.testnet.arc.io;",
  )
  expect(page.headers['cache-control']).toBe('no-cache')
  expect((await app.inject('/assets/app-1.js')).headers['cache-control']).toContain('immutable')
  expect((await app.inject('/../package.json')).statusCode).toBe(404)
  await app.close()
})
it('sends the small copy to a browser that can read it, under the same policy', async () => {
  await writeFile(join(folder, 'index.html.br'), 'small')
  const app = Fastify()
  await siteRoutes(app, folder)
  const page = await app.inject({ url: '/', headers: { 'accept-encoding': 'br' } })
  expect(page.headers).toMatchObject({
    'content-encoding': 'br',
    'cache-control': 'no-cache',
    'content-type': expect.stringContaining('text/html'),
  })
  expect(page.headers['content-security-policy']).toContain("default-src 'self'")
  await app.close()
})
it('says how to build the page when nobody has', async () => {
  const app = Fastify()
  expect(await siteRoutes(app, join(folder, 'nowhere'))).toBe(false)
  expect((await app.inject('/')).body).toContain('pnpm build')
  await app.close()
})

it('hands out the signed files that came with this copy, whole', async () => {
  const { evidenceKey } = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8')) as { evidenceKey: string }
  const recorded = new Recorded('evidence')
  const list = await recorded.list()
  expect(list.filter(r => r.kind === 'experiment')).toHaveLength(12)
  const orbit = (await recorded.find(list.find(r => r.name === 'R10')!.id))!
  expect(orbit.about.parts).toHaveLength(12)
  const top = Object.fromEntries(Object.entries(orbit.files).filter(([name]) => !name.includes('/')))
  expect(new Set(Object.values(verifyBundle(top, evidenceKey)))).toEqual(new Set(['verified']))
  expect(await recorded.find('../../package.json')).toBeNull()
})
