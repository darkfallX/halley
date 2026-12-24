/**
 * Is the code on Stellar the code in this repository? Compares the fingerprint of every contract three ways: the file we
 * keep, what runs at each public address, and, after `pnpm contracts:build`, a fresh build of the source.
 * Run: pnpm testnet:verify [--built]     (--built needs the fresh build, and no internet)
 */
import { readFile, readdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { sha256 } from '@orbit/domain'
import { ORIGINAL } from '@orbit/setup'
import { connect } from '@orbit/stellar'
import type { Manifest } from '@orbit/routes'

const { values } = parseArgs({ options: { built: { type: 'boolean' } } })
const m = JSON.parse(await readFile(ORIGINAL, 'utf8')) as Manifest
const code = m.code as Record<string, string>
let wrong = 0
const say = (ok: boolean, text: string) => {
  if (!ok) wrong++
  console.log(`${ok ? 'ok    ' : 'WRONG '}  ${text}`)
}

for (const name of (await readdir('config/testnet/code')).map(f => f.replace('.wasm', ''))) {
  const [kept, built] = await Promise.all(
    [`config/testnet/code/${name}.wasm`, `target/wasm32v1-none/release/${name.replaceAll('-', '_')}.wasm`].map(f =>
      readFile(f).then(sha256, () => null),
    ),
  )
  say(kept === code[name], `${name}: the file we keep has the fingerprint in the list, ${code[name]?.slice(0, 12)}`)
  if (values.built)
    say(
      built === code[name],
      `${name}: ${built ? 'a fresh build of the source is the same, byte for byte' : 'there is no fresh build. Run: pnpm contracts:build'}`,
    )
}
if (!values.built) {
  const chain = await connect()
  const places: [string, string][] = [
    ...Object.entries(m.pools).map(([, id]) => [id, 'lab-pool'] as [string, string]),
    ...m.feeds.map(id => [id, 'lab-feed'] as [string, string]),
    [m.policy, 'orbit-policy'],
    [m.guard, 'orbit-guard'],
    [m.registry, 'orbit-registry'],
    [m.treasury, 'orbit-consumer'],
    ...(m.connected
      ? ([
          [m.connected.venue, 'soroswap-venue'],
          [m.connected.agentLimit, 'agent-limit'],
        ] as [string, string][])
      : []),
  ]
  for (const [id, name] of places) say((await chain.code(id)) === code[name], `${id} on the test network runs ${name}`)
}
console.log(wrong ? `\n${wrong} did not match.` : '\nEverything matches.')
if (wrong) process.exitCode = 1
