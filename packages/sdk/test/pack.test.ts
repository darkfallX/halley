import { execFileSync, execSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'

let folder = ''
beforeAll(async () => void (folder = await mkdtemp(join(tmpdir(), 'halley-stranger-'))))
afterAll(() => rm(folder, { recursive: true, force: true }))

it('can be installed by a project that knows nothing of ours, and takes a silent server for a no', async () => {
  execFileSync(process.execPath, ['packages/sdk/pack.ts', folder])
  await writeFile(join(folder, 'package.json'), '{"type":"module"}')
  execSync('npm install --offline --no-audit --no-fund ./halley-sdk.tgz', { cwd: folder, stdio: 'ignore' })
  await writeFile(
    join(folder, 'pay.js'),
    `import { Halley, mayPay } from 'halley-sdk'
     console.log(JSON.stringify(await mayPay(new Halley('http://127.0.0.1:1'), { from: 'USDC', to: 'EURC', amount: '1' })))`,
  )
  const said = JSON.parse(execFileSync(process.execPath, ['pay.js'], { cwd: folder, encoding: 'utf8' }))
  expect(said).toMatchObject({ pay: false })
}, 120_000)
