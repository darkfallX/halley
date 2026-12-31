import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { verifyBundle } from '@orbit/evidence'
import { signerOf } from '@orbit/setup'
import { Recorded } from '../src/recorded.ts'
import { isPage, siteRoutes } from '../src/site.ts'

let folder: string
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'halley-site-'))
  await mkdir(join(folder, 'assets'))
  await copyFile('apps/web/index.html', join(folder, 'index.html'))
  await writeFile(join(folder, 'assets', 'app-1.js'), '1')
})
afterAll(() => rm(folder, { recursive: true }))

it('serves the page with a policy that only lets it talk to us and the public records', async () => {
  const app = Fastify()
  expect(await siteRoutes(app, folder)).not.toBeNull()
  const page = await app.inject('/')
  expect(page.statusCode).toBe(200)
  expect(page.headers['content-security-policy']).toContain(
    "connect-src 'self' https://horizon-testnet.stellar.org https://soroban-testnet.stellar.org https://soroban-rpc.testnet.stellar.gateway.fm https://rpc.testnet.arc.io https://arc-testnet.drpc.org;",
  )
  expect(page.headers['cache-control']).toBe('no-cache')
  expect((await app.inject('/assets/app-1.js')).headers['cache-control']).toContain('immutable')
  expect((await app.inject('/../package.json')).statusCode).toBe(404)
  await app.close()
})
it('hands out the exam, also on a host that only gets what the program needs', async () => {
  const app = Fastify()
  await siteRoutes(app, folder)
  expect((await app.inject('/exam.mjs')).body).toBe(await readFile('exam.mjs', 'utf8'))
  expect((await readFile('.dockerignore', 'utf8')).split(/\r?\n/)).toContain('!exam.mjs')
  await app.close()
})
it.each(['halley-sdk.tgz', 'halley-addon.zip'])('hands out %s, and always the newest', async name => {
  await writeFile(join(folder, name), 'packed')
  const app = Fastify()
  await siteRoutes(app, folder)
  const file = await app.inject(`/${name}`)
  expect([file.statusCode, file.body, file.headers['cache-control']]).toEqual([200, 'packed', 'no-cache'])
  await app.close()
})
it('sends the small copy of a file to a browser that can read it', async () => {
  await writeFile(join(folder, 'assets', 'app-1.js.br'), 'small')
  const app = Fastify()
  await siteRoutes(app, folder)
  const file = await app.inject({ url: '/assets/app-1.js', headers: { 'accept-encoding': 'br' } })
  expect(file.headers['content-encoding']).toBe('br')
  expect(file.body).toBe('small')
  await app.close()
})
it('gives a link preview the whole address of its picture, and believes no odd address', async () => {
  const app = Fastify()
  await siteRoutes(app, folder)
  const picture = async (headers: Record<string, string>) =>
    /og:image" content="([^"]*)"/.exec((await app.inject({ url: '/', headers })).body)?.[1]
  expect(await picture({ host: 'halley.example', 'x-forwarded-proto': 'https' })).toBe('https://halley.example/card.jpg')
  expect(await picture({ host: 'localhost:8787' })).toBe('http://localhost:8787/card.jpg')
  expect(await picture({ host: 'a"><script>' })).toBe('/card.jpg')
  await app.close()
})
it('gives the words of the front page only to the front page', async () => {
  const built = await mkdtemp(join(tmpdir(), 'halley-built-'))
  const html = await readFile('apps/web/index.html', 'utf8')
  await writeFile(join(built, 'index.html'), html.replace('"root">', '"root"><!--first--><h1>In orbit.</h1>\n<p>$1</p><!--/first-->'))
  const app = Fastify()
  const page = await siteRoutes(app, built)
  app.setNotFoundHandler((request, reply) => page!(request, reply, isPage(request.url) ? 200 : 404))
  for (const url of ['/', '/?from=a-friend']) expect((await app.inject(url)).body, url).toContain('<h1>In orbit.</h1>')
  for (const url of ['/fly', '/fly?x=/', '/receipt/1', '/nowhere', '/index.html']) {
    const { body } = await app.inject(url)
    expect(body, url).toContain('<div id="root"></div>')
    expect(body, url).not.toContain('In orbit.')
  }
  expect((await app.inject('/index.html')).statusCode).toBe(404)
  await app.close()
  await rm(built, { recursive: true })
})
it('knows every page of the website', async () => {
  const routes = [...(await readFile('apps/web/src/App.tsx', 'utf8')).matchAll(/path="(\/[^"]*)"/g)].map(m => m[1]!)
  expect(routes.length).toBeGreaterThan(7)
  for (const route of routes) {
    expect(isPage(route.replace(':id?', 'x').replace(':id', 'x')), route).toBe(true)
    if (route.endsWith('/:id?')) expect(isPage(route.replace('/:id?', '')), route).toBe(true)
  }
  expect(isPage('/size?from=USDC')).toBe(true)
  for (const other of ['/wp-admin', '/.env', '/receipt', '/receipt/a/b', '/sizes', '//size']) expect(isPage(other), other).toBe(false)
})
it('says how to build the page when nobody has', async () => {
  const app = Fastify()
  expect(await siteRoutes(app, join(folder, 'nowhere'))).toBeNull()
  expect((await app.inject('/')).body).toContain('pnpm build')
  await app.close()
})

it('hands out the signed files that came with this copy, whole', async () => {
  const recorded = new Recorded('evidence')
  const list = await recorded.list()
  expect(list.filter(r => r.kind === 'experiment')).toHaveLength(13)
  const orbit = (await recorded.find(list.find(r => r.name === 'R10')!.id))!
  expect(orbit.about.parts).toHaveLength(12)
  const top = Object.fromEntries(Object.entries(orbit.files).filter(([name]) => !name.includes('/')))
  expect(new Set(Object.values(verifyBundle(top, (await signerOf(top)).evidenceKey)))).toEqual(new Set(['verified']))
  expect(await recorded.find('../../package.json')).toBeNull()
})
