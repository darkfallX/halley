import { mkdir, readFile } from 'node:fs/promises'
import { openStore } from '@orbit/db'
import { loadKeys } from '@orbit/keys'
import { type Kit, Looks, PaidReports } from '@orbit/journeys'
import { type KnownCoin, ReadOnlyNetwork, type Watch, capacity } from '@orbit/mirror'
import { type Manifest, labCapacity } from '@orbit/routes'
import { TESTNET, connect, patient } from '@orbit/stellar'
import { Alerter } from './alerts.ts'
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

const watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as Watch
// The watcher asks the next provider when one is silent, so it is not patient.
const network = new ReadOnlyNetwork(watch, fetch)
// Trips use other people's libraries, which take no `fetch` of ours. So it is replaced for the whole program.
// Asking Stellar's servers twice is harmless: a signed transaction only ever runs once.
globalThis.fetch = patient(fetch, { harmless: [TESTNET.rpc, TESTNET.backupRpc].map(url => new URL(url).host) })

const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
await mkdir('.data', { recursive: true })
const [keys, chain, store] = [await loadKeys(), await connect(), await openStore('.data/db')]
// Trips and experiments ask another provider, so that they can never slow the public lap down.
const labChain = await connect(TESTNET.backupRpc).catch(() => chain)
const { coins } = JSON.parse(await readFile('config/mainnet/coins.json', 'utf8')) as { coins: KnownCoin[] }
const port = number('PORT', 8787)
const looks = new Looks({ store, chain: labChain, seller: keys.seller, newest: async () => (await store.observations<object>('mainnet', 1))[0] ?? null })
const reports = new PaidReports({ store, chain: labChain, payTo: keys.seller.publicKey(), key: keys.evidence })
const kit: Kit = { shop: `http://127.0.0.1:${port}`, seller: keys.seller, looks, reports, evidenceKey: manifest.evidenceKey, feeders: [keys.feeder1, keys.feeder2], sponsor: keys.sponsor, traveller: keys.traveller, arcKey: keys.arc, real: new ReadOnlyNetwork(watch, fetch), coins }
const engine = new Engine({ store, chain, labChain, manifest, keys, everyMinutes, kit, readyTarget: number('READY_ACCOUNTS', 3) })
// Only for hearing alerts on this same computer. Never set it on a public server.
const alerts = { key: keys.evidence, allow: { local: process.env.LOCAL_ALERTS === '1' } }
const app = await buildServer({
  measure: async (where, from, to, question, maxLossBps) => {
    if (where === 'mainnet') return capacity(network, from, to, question, maxLossBps)
    await engine.wakeFeeds()
    return labCapacity(from, to, question, { live: { chain, manifest }, maxLossBps })
  },
  alerts, shop: { looks, reports }, store, manifest, wake: engine.wake, readyAccounts: () => engine.readyAccounts, everyMinutes, watchSeconds, trustProxy: process.env.TRUST_PROXY === '1',
  site: 'apps/web/dist', evidence: 'evidence',
})

await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' })
console.log(`Halley is listening on ${app.listeningOrigin}. Laps run on the test network. The real network is only watched.`)
const watcher = watchSeconds ? new Watcher(store, network, watchSeconds) : null
watcher?.start()
await engine.start()
const alerter = new Alerter({ store, ...alerts, everyMinutes, watchSeconds, readyAccounts: () => engine.readyAccounts })
alerter.start()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    console.log('Finishing the laps in progress, then stopping.')
    await app.close()
    await Promise.all([engine.stop(), watcher?.stop(), alerter.stop()])
    await store.close()
    process.exit(0)
  })
}
