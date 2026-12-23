import { mkdir, readFile } from 'node:fs/promises'
import { openStore } from '@orbit/db'
import { loadKeys } from '@orbit/keys'
import { ReadOnlyNetwork, type Watch, capacity } from '@orbit/mirror'
import { type Manifest, labCapacity } from '@orbit/routes'
import { TESTNET, connect } from '@orbit/stellar'
import { Engine } from './engine.ts'
import { buildServer } from './server.ts'
import { Watcher } from './watcher.ts'

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`)
  return value
}
const everyMinutes = number('LAP_EVERY_MINUTES', 5) || null
const watchSeconds = number('WATCH_EVERY_SECONDS', 60) || null

const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
await mkdir('.data', { recursive: true })
const [keys, chain, store] = [await loadKeys(), await connect(), await openStore('.data/db')]
const labChain = await connect(TESTNET.backupRpc).catch(() => chain)
const engine = new Engine({ store, chain, labChain, manifest, keys, everyMinutes, readyTarget: number('READY_ACCOUNTS', 3) })
const network = new ReadOnlyNetwork(JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as Watch)
const app = await buildServer({
  measure: async (where, from, to, question, maxLossBps) => {
    if (where === 'mainnet') return capacity(network, from, to, question, maxLossBps)
    await engine.wakeFeeds()
    return labCapacity(from, to, question, { live: { chain, manifest }, maxLossBps })
  },
  store, manifest, wake: engine.wake, readyAccounts: () => engine.readyAccounts, everyMinutes, watchSeconds, trustProxy: process.env.TRUST_PROXY === '1',
})

await app.listen({ port: number('PORT', 8787), host: process.env.HOST ?? '127.0.0.1' })
console.log(`Halley is listening on ${app.listeningOrigin}. Laps run on the test network. The real network is only watched.`)
const watcher = watchSeconds ? new Watcher(store, network, watchSeconds) : null
watcher?.start()
await engine.start()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    console.log('Finishing the laps in progress, then stopping.')
    await app.close()
    await Promise.all([engine.stop(), watcher?.stop()])
    await store.close()
    process.exit(0)
  })
}
