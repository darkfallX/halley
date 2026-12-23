import { mkdir, readFile } from 'node:fs/promises'
import { openStore } from '@orbit/db'
import { loadKeys } from '@orbit/keys'
import type { Manifest } from '@orbit/routes'
import { connect } from '@orbit/stellar'
import { Engine } from './engine.ts'
import { buildServer } from './server.ts'

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`)
  return value
}
const everyMinutes = number('LAP_EVERY_MINUTES', 5) || null

const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
await mkdir('.data', { recursive: true })
const [keys, chain, store] = [await loadKeys(), await connect(), await openStore('.data/db')]
const engine = new Engine({ store, chain, manifest, keys, everyMinutes, readyTarget: number('READY_ACCOUNTS', 3) })
const app = await buildServer({ store, manifest, wake: engine.wake, readyAccounts: () => engine.readyAccounts, everyMinutes, trustProxy: process.env.TRUST_PROXY === '1' })

await app.listen({ port: number('PORT', 8787), host: process.env.HOST ?? '127.0.0.1' })
console.log(`Halley is listening on ${app.listeningOrigin}. Test network only.`)
await engine.start()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    console.log('Finishing the laps in progress, then stopping.')
    await app.close()
    await engine.stop()
    await store.close()
    process.exit(0)
  })
}
