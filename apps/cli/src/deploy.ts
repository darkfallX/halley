/** Sets up the whole lab on the test network. Safe to run again. */
import { readFile, writeFile } from 'node:fs/promises'
import { loadKeys } from '@orbit/keys'
import type { Manifest } from '@orbit/routes'
import { ORIGINAL, OWN, isOurs, setUp } from '@orbit/setup'
import { connect } from '@orbit/stellar'

const keys = await loadKeys()
const original: Manifest = JSON.parse(await readFile(ORIGINAL, 'utf8'))
const manifest = await setUp({
  chain: await connect(),
  keys,
  stored: original.code,
  onStep: (name, result) => console.log(`${name}: ${result}`),
})
const file = isOurs(original, keys) ? ORIGINAL : OWN
await writeFile(file, JSON.stringify(manifest, null, 2) + '\n')
console.log(`\nDone. The public addresses are in ${file}`)
