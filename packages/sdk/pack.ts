/**
 * Makes the package that other projects install, with plain JavaScript and types inside. The website's build puts it where
 * anybody can fetch it: npm install <server>/halley-sdk.tgz. Run: node packages/sdk/pack.ts <folder>
 */
import { execFileSync, execSync } from 'node:child_process'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import own from './package.json' with { type: 'json' }

const here = fileURLToPath(new URL('.', import.meta.url))
const to = resolve(process.argv[2] ?? '.')
const folder = await mkdtemp(join(tmpdir(), 'halley-sdk-'))
const compiler = join(createRequire(import.meta.url).resolve('typescript/package.json'), '../bin/tsc')
const how =
  '--declaration --rewriteRelativeImportExtensions --target es2022 --module nodenext --lib es2023,dom,dom.iterable,dom.asynciterable'
execFileSync(
  process.execPath,
  [
    compiler,
    join(here, 'src/index.ts'),
    '--ignoreConfig',
    '--outDir',
    join(folder, 'dist'),
    '--strict',
    '--skipLibCheck',
    ...how.split(' '),
  ],
  { stdio: 'inherit' },
)
const entry = { types: './dist/index.d.ts', default: './dist/index.js' }
await writeFile(
  join(folder, 'package.json'),
  JSON.stringify(
    {
      name: 'halley-sdk',
      version: own.version,
      description: own.description,
      license: 'MIT',
      repository: 'github:darkfallX/halley',
      type: 'module',
      exports: entry,
      types: entry.types,
      files: ['dist'],
      engines: { node: '>=20' },
    },
    null,
    2,
  ),
)
await cp(join(here, 'README.md'), join(folder, 'README.md'))
execSync('npm pack --silent', { cwd: folder, stdio: 'ignore' }) // a shell, because npm is a script on Windows
await cp(join(folder, `halley-sdk-${own.version}.tgz`), join(to, 'halley-sdk.tgz'))
await rm(folder, { recursive: true, force: true })
console.log(`halley-sdk ${own.version} is in ${join(to, 'halley-sdk.tgz')}`)
