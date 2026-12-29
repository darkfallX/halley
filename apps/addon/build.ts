/**
 * Makes the browser add-on in apps/addon/dist/halley-addon, a folder that a browser can load, and one ZIP of it. The website's build
 * puts the ZIP where anybody can fetch it. Run: node apps/addon/build.ts [folder for the ZIP] [--server http://127.0.0.1:8787]
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { build } from 'vite'
import own from './package.json' with { type: 'json' }
import { zip } from './zip.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { server: { type: 'string', default: 'https://orbitapi-production-374bf4ee.up.railway.app' } },
})
const here = fileURLToPath(new URL('.', import.meta.url))
const folder = join(here, 'dist/halley-addon')
const file = join(resolve(positionals[0] ?? join(here, 'dist')), 'halley-addon.zip')
const server = new URL(values.server).origin

/** The sites that it runs on, and no others: where people swap, the wallet's own test page, our page, and a builder's own computer. */
const SITES = [
  'https://*.soroswap.finance/*',
  'https://*.aqua.network/*',
  'https://*.stellarx.com/*',
  'https://play.varialwallet.com/*',
  `${server}/*`,
  'http://localhost/*',
  'http://127.0.0.1/*',
]
const icons = Object.fromEntries([16, 32, 48, 128].map(size => [size, `icon-${size}.png`]))
const manifest = {
  manifest_version: 3,
  name: 'Halley',
  description: 'A fair price for your swap on Stellar, or nothing moves.',
  version: own.version,
  homepage_url: `${server}/addon`,
  minimum_chrome_version: '116',
  icons,
  action: { default_popup: 'popup.html', default_icon: icons },
  permissions: ['storage'],
  host_permissions: [`${server}/v1/price`],
  background: { service_worker: 'worker.js' },
  content_scripts: [
    { matches: SITES, js: ['bridge.js'], run_at: 'document_start' },
    { matches: SITES, js: ['page.js'], run_at: 'document_start', world: 'MAIN' },
  ],
}

await rm(folder, { recursive: true, force: true })
await mkdir(folder, { recursive: true })
for (const part of ['page', 'bridge', 'worker', 'popup'])
  await build({
    configFile: false,
    root: here,
    logLevel: 'warn',
    define: { SERVER: JSON.stringify(server) },
    build: {
      target: 'es2022',
      outDir: folder,
      emptyOutDir: false,
      copyPublicDir: false,
      lib: { entry: join(here, `src/${part}.ts`), formats: ['iife'], name: 'halley', fileName: () => `${part}.js` },
    },
  })
await writeFile(join(folder, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
for (const file of ['popup.html', 'popup.css']) await cp(join(here, 'src', file), join(folder, file))
await cp(join(here, 'icons'), folder, { recursive: true })

const names = (await readdir(folder)).sort()
const files = await Promise.all(names.map(async name => ({ name: `halley-addon/${name}`, data: await readFile(join(folder, name)) })))
await writeFile(file, zip(files))
console.log(`Halley's add-on ${own.version} is in ${folder}, and in ${file}`)
