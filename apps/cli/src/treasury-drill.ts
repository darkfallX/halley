/** Drill: the treasury must trade what the last lap covered, and refuse anything larger. */
import { readFile } from 'node:fs/promises'
import { FeedKeeper, type Manifest } from '@orbit/routes'
import { address, call, connect, intent, symbol } from '@orbit/stellar'
import { loadKeys } from '@orbit/keys'

const m: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
const [keys, chain] = [await loadKeys(), await connect()]
const json = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v))
console.log('last lap', json(await chain.read(m.registry, 'latest', symbol('OUT'))).slice(0, 260))
await new FeedKeeper(chain, m, [keys.feeder1, keys.feeder2]).fresh()
for (const units of [1n, 2n]) {
  const before = await chain.balance(m.assets.ODUSD, m.treasury)
  const nonce = (await chain.read(m.guard, 'next_nonce', address(m.treasury))) as bigint
  const order = intent({
    owner: m.treasury, recipient: m.treasury, route: 'OUT', revision: 1, venue: m.pools.B, token_in: m.assets.ODUSD, token_out: m.assets.ODEUR,
    amount_in: units * 10_000_000n, min_out: 0n, nonce, expires_ledger: (await chain.ledger()) + 20,
  })
  const done = await chain.send(keys.owner, call(m.treasury, 'trade', order))
  console.log(`${units} unit: ${json(done.value)}, treasury paid ${before - (await chain.balance(m.assets.ODUSD, m.treasury))}, fee ${done.feePaid}, ${done.hash}`)
}
