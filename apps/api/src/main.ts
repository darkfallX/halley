import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { openStore } from '@orbit/db'
import { loadKeys, publicKeyOf } from '@orbit/keys'
import { type Kit, Looks, PaidReports, XLM, loadLibraries } from '@orbit/journeys'
import { AccountCheck, type KnownCoin, ReadOnlyNetwork, SwapWatch, type Watch, capacity } from '@orbit/mirror'
import { lastingKey } from '@orbit/evidence'
import { type Manifest, labCapacity } from '@orbit/routes'
import type { Observation, Status } from '@orbit/sdk'
import { OWN, STEPS, allowAquarius, findNotary, isOurs, readManifest, setAside, setUp, wasWiped } from '@orbit/setup'
import { TESTNET, connect, ending, patient } from '@orbit/stellar'
import { Alerter } from './alerts.ts'
import { Engine } from './engine.ts'
import { Marker } from './marks.ts'
import { Notary } from './notary.ts'
import { sender } from './send.ts'
import { buildServer } from './server.ts'
import { readSettings } from './settings.ts'
import { Shelf } from './shelf.ts'
import { longestQuiet, watchOver } from './watchdog.ts'
import { Watcher } from './watcher.ts'

const settings = (() => {
  try {
    return readSettings(process.env)
  } catch (error) {
    console.error((error as Error).message)
    process.exit(1)
  }
})()
const { everyMinutes, orbitMinutes, backUpHours, watchSeconds, port } = settings

const watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as Watch
// The watcher asks the next provider when one is silent, so it is not patient.
const network = new ReadOnlyNetwork(watch, ending(fetch))
// Trips use other people's libraries, which take no `fetch` of ours. So it is replaced for the whole program.
// Asking Stellar's servers twice is harmless: a signed transaction only ever runs once.
globalThis.fetch = patient(fetch, { harmless: [TESTNET.rpc, TESTNET.backupRpc].map(url => new URL(url).host) })

await mkdir('.data', { recursive: true })
const open = () =>
  openStore('.data/db').catch((error: Error) => {
    console.error(error.message)
    process.exit(1)
  })
let store = await open()
const [keys, chain] = [await loadKeys(), await connect()]
if (await wasWiped(chain, await store.lastSettled())) {
  await store.close()
  await setAside()
  console.log(
    'Stellar has wiped its test network. The old records are kept in .data, with the date in their names. Starting again on the new one.',
  )
  store = await open()
}
// Trips and experiments ask another provider, so that they can never slow the public lap down.
const labChain = await connect(TESTNET.backupRpc).catch(() => chain)
const { coins } = JSON.parse(await readFile('config/mainnet/coins.json', 'utf8')) as { coins: KnownCoin[] }
const looks = new Looks({
  store,
  chain: labChain,
  seller: keys.seller,
  newest: async () => (await store.observations<object>('mainnet', 1))[0] ?? null,
})
const reports = new PaidReports({ store, chain: labChain, payTo: keys.seller.publicKey(), key: keys.evidence })
const kit: Kit = {
  shop: `http://127.0.0.1:${port}`,
  seller: keys.seller,
  looks,
  reports,
  evidenceKey: publicKeyOf(keys.evidence),
  feeders: [keys.feeder1, keys.feeder2],
  sponsor: keys.sponsor,
  traveller: keys.traveller,
  arcKey: keys.arc,
  real: new ReadOnlyNetwork(watch, fetch),
  coins,
}
const readyTarget = settings.readyAccounts
const written = await readManifest()
// Ours, and still there: after a wipe, the addresses are only a memory.
let manifest: Manifest | null = isOurs(written, keys) && (await chain.code(written.guard)) ? written : null
let engine: Engine | null = null
let shelf: Shelf | null = null
const lasting = lastingKey(keys.evidence)
let notaryAt: string | null = null
let notary: Notary | null = null
const swaps = watchSeconds ? new SwapWatch(network, watchSeconds) : null
const marker = swaps ? new Marker({ store, chain: labChain, key: keys.prices, swaps }) : null
const accounts = watchSeconds ? new AccountCheck(network) : null
let watchdog: ReturnType<typeof watchOver> | null = null
let settingUp: Status['settingUp'] = null
const alerts = { key: keys.evidence, allow: { local: settings.localAlerts } }
const app = await buildServer({
  measure: async (where, from, to, question, maxLossBps) => {
    if (where === 'mainnet') {
      // The same prices as the answer before a payment, so that the two cannot disagree on one page.
      const [newest] = await store.observations<Observation>('mainnet', 1)
      return capacity(network, from, to, question, maxLossBps, undefined, newest?.body)
    }
    if (!engine || !manifest) throw new Error('asked before the test pools were ready')
    await engine.wakeFeeds()
    return labCapacity(from, to, question, { live: { chain, manifest }, maxLossBps })
  },
  send: sender(watch, ending(fetch)),
  swaps,
  marks: () => marker,
  accounts,
  alerts,
  shop: { looks, reports },
  shelf: () => shelf,
  // On your own computer you are the only visitor.
  limits: settings.host === '127.0.0.1' ? { roundsPerHour: 1_000 } : {},
  store,
  addresses: () => (engine ? manifest : null),
  settingUp: () => settingUp,
  wake: () => engine?.wake(),
  readyAccounts: () => engine?.readyAccounts ?? 0,
  everyMinutes,
  orbitMinutes,
  watchSeconds,
  trustProxy: settings.trustProxy,
  visitorHeader: settings.visitorHeader,
  commit: settings.commit,
  notary: () => (notaryAt ? { contract: notaryAt, signer: lasting.id } : null),
  site: 'apps/web/dist',
  evidence: 'evidence',
  funds: async () => ({ account: keys.admin.publicKey(), xlm: (await chain.balance(XLM.contract, keys.admin.publicKey())).toString() }),
})

await loadLibraries().catch((error: Error) => console.error('loading:', error.message))
try {
  await app.listen({ port, host: settings.host })
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
  console.error(`Something else is using port ${port}. Choose another one by setting PORT, for example PORT=8800.`)
  await store.close()
  process.exit(1)
}
console.log(`Halley is listening on ${app.listeningOrigin}. Laps run on the test network. The real network is only watched.`)
let pricesReady = false
const watcher = watchSeconds ? new Watcher(store, network, watchSeconds, look => pricesReady && marker?.seen(look)) : null
if (marker)
  void chain.fund(marker.account).then(
    () => (pricesReady = true),
    (error: Error) => console.error('prices:', error.message),
  )
watcher?.start()
swaps?.start()
// The watch of the week reads its prices first. Horizon gives both of them together only so many.
setTimeout(() => accounts?.start(), 120_000).unref()
const alerter = new Alerter({ store, ...alerts, everyMinutes, orbitMinutes, watchSeconds, readyAccounts: () => engine?.readyAccounts ?? 0 })
alerter.start()
// The database runs inside this program, so only this program can copy it while it works.
const backUp = () =>
  store.backUp('.data/backups', 8).then(
    path => console.log(`saved a copy of the database: ${path}`),
    (error: Error) => console.error('backup:', error.message),
  )
if (backUpHours) setInterval(backUp, backUpHours * 3_600_000).unref()
// It never stops, so it has to clean up after itself. Otherwise a small disk is full within days.
const tidy = () => store.tidy().catch((error: Error) => console.error('tidying up:', error.message))
void tidy()
setInterval(tidy, 3_600_000).unref()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    console.log('Finishing the laps in progress, then stopping.')
    accounts?.stop()
    await watchdog?.stop()
    await app.close()
    await Promise.all([notary?.stop(), engine?.stop(), shelf?.stop(), watcher?.stop(), swaps?.stop(), marker?.stop(), alerter.stop()])
    await store.close()
    process.exit(0)
  })
}

// The keys that made the committed addresses are not in the code. A new copy makes its own, and visitors can look round meanwhile.
let done = 0
let problem: string | null = null
while (!manifest) {
  settingUp = { done, of: STEPS, problem }
  try {
    const made = await setUp({
      chain,
      keys,
      stored: written.code,
      onStep: (name, _result, count) => {
        done = Math.max(done, count)
        settingUp = { done, of: STEPS, problem: null }
        console.log(`setting up ${count}/${STEPS}: ${name}`)
      },
    })
    await writeFile(OWN, JSON.stringify(made, null, 2) + '\n')
    manifest = made
  } catch (error) {
    console.error('setting up:', (error as Error).message)
    problem = 'the test network did not answer as it should'
    settingUp = { done, of: STEPS, problem }
    await new Promise(wait => setTimeout(wait, 15_000))
  }
}
settingUp = null
engine = new Engine({ store, chain, labChain, manifest, keys, everyMinutes, orbitMinutes, kit, readyTarget })
const laps = engine
if (everyMinutes)
  watchdog = watchOver({
    longest: longestQuiet(everyMinutes),
    lapsOver: () => laps.lapsOver,
    onHold: async () => (await store.held('R01')) !== null,
  })
await engine.start()
if (settings.readyCopies) {
  shelf = new Shelf({
    store,
    chain: await connect(),
    code: manifest.code,
    master: keys.admin,
    key: keys.evidence,
    target: settings.readyCopies,
  })
  shelf.start()
}
// Never in the way: without a notary everything else works as before.
const openNotary = async () => {
  try {
    notaryAt = await findNotary(labChain)
    if (!notaryAt) return console.log('The notary for receipts is not on this test network any more.')
    await chain.fund(keys.notary.publicKey()) // its account may be newer than this copy
    notary = new Notary({ store, chain: labChain, contract: notaryAt, key: lasting, payer: keys.notary })
    notary.start()
  } catch (error) {
    console.error('notary:', (error as Error).message)
    setTimeout(openNotary, 60_000).unref()
  }
}
await openNotary()
// The same goes for this one: without it, trips trade at Soroswap and at Stellar's own exchange.
const openAquarius = async () => {
  try {
    const routes = await allowAquarius(labChain, keys.admin, manifest)
    if (routes.length) console.log(`Our rules now allow Aquarius too: ${routes.join(', ')}`)
  } catch (error) {
    console.error('aquarius:', (error as Error).message)
    setTimeout(openAquarius, 60_000).unref()
  }
}
await openAquarius()
