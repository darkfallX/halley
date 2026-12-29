/**
 * Is the code on Stellar the code in this repository? Compares the fingerprint of every contract three ways: the file we
 * keep, what runs at each public address, and, after `pnpm contracts:build`, a fresh build of the source.
 * Run: pnpm testnet:verify [--built]     (--built needs the fresh build, and no internet)
 */
import { readFile, readdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { sha256 } from '@orbit/domain'
import { AQUARIUS } from '@orbit/journeys'
import { NOTARY, ORIGINAL, PUBLIC } from '@orbit/setup'
import { connect } from '@orbit/stellar'
import type { Manifest } from '@orbit/routes'
import { fingerprintInAnyOrder } from './wasm.ts'
import { deployed } from './deployed.ts'

const { values } = parseArgs({ options: { built: { type: 'boolean' } } })
const m = JSON.parse(await readFile(ORIGINAL, 'utf8')) as Manifest
const live = JSON.parse(await readFile(PUBLIC, 'utf8')) as Manifest
const notary = JSON.parse(await readFile(NOTARY, 'utf8')) as { contract: string; code: string }
const aquarius = JSON.parse(await readFile(AQUARIUS, 'utf8')) as { contract: string; code: string }
const code = { ...m.code, 'receipt-notary': notary.code, 'aquarius-venue': aquarius.code } as Record<string, string>
/** One of each for every copy, so they are not in the lists of the two deployments. */
const SHARED = ['receipt-notary', 'aquarius-venue']
let wrong = 0
const say = (ok: boolean, text: string) => {
  if (!ok) wrong++
  console.log(`${ok ? 'ok    ' : 'WRONG '}  ${text}`)
}
const places = deployed(m, live, notary.contract, aquarius.contract)
for (const name of new Set(places.map(p => p.name))) {
  if (!SHARED.includes(name)) say(!!code[name] && live.code[name] === code[name], `${name}: both deployments list the same code`)
}

for (const name of (await readdir('config/testnet/code')).map(f => f.replace('.wasm', ''))) {
  const kept = await readFile(`config/testnet/code/${name}.wasm`)
  say(sha256(kept) === code[name], `${name}: the file we keep has the fingerprint in the list, ${code[name]?.slice(0, 12)}`)
  if (!values.built) continue
  const built = await readFile(`target/wasm32v1-none/release/${name.replaceAll('-', '_')}.wasm`).catch(() => null)
  if (!built) say(false, `${name}: there is no fresh build. Run: pnpm contracts:build`)
  else if (built.equals(kept)) say(true, `${name}: a fresh build of the source is the same, byte for byte`)
  else if (fingerprintInAnyOrder(built) === fingerprintInAnyOrder(kept))
    say(true, `${name}: a fresh build has exactly the same functions, stored in another order. Rust orders them differently on each system`)
  else say(false, `${name}: a fresh build of the source is different`)
}
if (!values.built) {
  try {
    const chain = await connect()
    for (const { id, name, copy } of places) say((await chain.code(id)) === code[name], `${copy}: ${id} on the test network runs ${name}`)
  } catch (error) {
    console.error('Could not finish reading the test network.', error instanceof Error ? error.message : 'Try again later.')
    process.exitCode = 3
  }
}
if (wrong) {
  console.log(`\n${wrong} did not match.`)
  process.exitCode = 1
} else if (!process.exitCode) console.log('\nEverything matches.')
