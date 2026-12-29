import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { sha256 } from '@orbit/domain'
import { loadKeys } from '@orbit/keys'
import { connect } from '@orbit/stellar'
import { Address, Operation, type xdr } from '@stellar/stellar-sdk'

/** Puts a contract without an owner on the test network, once for every copy of Halley, and writes down where it is. */
export async function putForAll(name: string, file: string, constructorArgs: xdr.ScVal[] = [], more: object = {}) {
  const [{ admin }, chain, wasm] = [await loadKeys(), await connect(), await readFile(`config/testnet/code/${name}.wasm`)]
  const code = sha256(wasm)
  if (!(await chain.hasCode(code))) await chain.send(admin, Operation.uploadContractWasm({ wasm }))
  const made = await chain.send(
    admin,
    Operation.createCustomContract({
      address: Address.fromString(admin.publicKey()),
      wasmHash: Buffer.from(code, 'hex'),
      salt: randomBytes(32),
      constructorArgs,
    }),
  )
  await writeFile(file, `${JSON.stringify({ contract: String(made.value), code, ...more }, null, 2)}\n`)
  console.log(`${name} is at ${made.value}, in ledger ${made.ledger}. Its address is in ${file}`)
}
