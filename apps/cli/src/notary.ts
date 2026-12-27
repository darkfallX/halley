/**
 * Puts the notary for receipts on the test network, once for everybody: it needs no owner and keeps no secret, so every copy
 * of Halley can use the same one. Run: node apps/cli/src/notary.ts
 */
import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { sha256 } from '@orbit/domain'
import { loadKeys } from '@orbit/keys'
import { NOTARY } from '@orbit/setup'
import { connect } from '@orbit/stellar'
import { Address, Operation } from '@stellar/stellar-sdk'

const [{ admin }, chain, wasm] = [await loadKeys(), await connect(), await readFile('config/testnet/code/receipt-notary.wasm')]
const code = sha256(wasm)
if (!(await chain.hasCode(code))) await chain.send(admin, Operation.uploadContractWasm({ wasm }))
const made = await chain.send(
  admin,
  Operation.createCustomContract({
    address: Address.fromString(admin.publicKey()),
    wasmHash: Buffer.from(code, 'hex'),
    salt: randomBytes(32),
  }),
)
await writeFile(NOTARY, `${JSON.stringify({ contract: String(made.value), code }, null, 2)}\n`)
console.log(`The notary is at ${made.value}, in ledger ${made.ledger}. Its address is in ${NOTARY}`)
