/**
 * Drill: make Pool C quote fairly but pay 10% less, and tell the server nothing.
 * Halley has to stop there, name it, and warn the treasury. Then the pool is repaired.
 * Needs a running server with public laps.
 */
import { readFile } from 'node:fs/promises'
import { FeedKeeper, type Manifest } from '@orbit/routes'
import { Halley, type Status } from '@orbit/sdk'
import { address, call, connect, intent, symbol, u32 } from '@orbit/stellar'
import { loadKeys } from '@orbit/keys'

const m: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
const [keys, chain, halley] = [await loadKeys(), await connect(), new Halley(process.argv[2] ?? 'http://127.0.0.1:8787')]
const began = Date.now()
const say = (text: string) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)}s  ${text}`)

async function until(what: string, ok: (s: Status) => boolean) {
  for (;;) {
    const status = await halley.status()
    if (ok(status)) return status
    if (Date.now() - began > 480_000) throw new Error(`gave up waiting until ${what}`)
    await new Promise(done => setTimeout(done, 1_000))
  }
}
const health = async (after: number) => {
  for (;;) {
    const lap = (await chain.read(m.registry, 'latest', symbol('OUT'))) as { health: number; measured_ledger: number }
    if (lap.measured_ledger > after) return lap
    if (Date.now() - began > 480_000) throw new Error('the public record never changed')
    await new Promise(done => setTimeout(done, 1_500))
  }
}
async function askTreasury() {
  await new FeedKeeper(chain, m, [keys.feeder1, keys.feeder2]).fresh()
  const [nonce, ledger] = [(await chain.read(m.guard, 'next_nonce', address(m.treasury))) as bigint, await chain.ledger()]
  const order = intent({ owner: m.treasury, recipient: m.treasury, route: 'OUT', revision: 1, venue: m.pools.B, token_in: m.assets.ODUSD, token_out: m.assets.ODEUR, amount_in: 10_000_000n, min_out: 0n, nonce, expires_ledger: ledger + 20 })
  const done = await chain.send(keys.owner, call(m.treasury, 'trade', order))
  say(`treasury asked to trade: ${JSON.stringify(done.value)}  ${done.hash}`)
}

const before = await until('the dollar is home', s => s.dollar === 'home')
say('dollar is home')
let ledger = (await chain.ledger()) - 1
const broken = await chain.send(keys.admin, call(m.pools.C, 'set_short_delivery', u32(1_000)))
const brokenAt = Date.now()
say(`Pool C secretly broken  ${broken.hash}`)
try {
  const stopped = await until('it stops', s => s.dollar === 'stopped' && s.lastLap?.id !== before.lastLap?.id)
  const { stoppedAt, accounting } = stopped.lastLap!.report!
  say(`STOPPED at ${stoppedAt!.venueName}, step "${stoppedAt!.step}", code ${stoppedAt!.code}. Named ${Math.round((Date.now() - brokenAt) / 1000)}s after it broke. Still holding ${accounting.leftOver} ODEUR`)
  if (stoppedAt!.venue !== m.pools.C) throw new Error('it named the wrong place')
  say(`public record on Stellar: health ${(await health(ledger)).health} (2 means stuck)`)
  await askTreasury()
} finally {
  ledger = await chain.ledger()
  await chain.send(keys.admin, call(m.pools.C, 'set_short_delivery', u32(0)))
  say('Pool C repaired')
}
await until('it is home again', s => s.dollar === 'home')
say('dollar is home again')
say(`public record on Stellar: health ${(await health(ledger)).health} (1 means returned)`)
await askTreasury()
