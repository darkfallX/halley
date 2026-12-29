import { Contract, StrKey, type rpc, xdr } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { Chain } from '../src/index.ts'

const id = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n))
/** A network with one contract on it, which runs this. */
const running = (executable: xdr.ContractExecutable, shared?: Uint8Array) => {
  const entry = new xdr.ContractDataEntry({
    ext: xdr.ExtensionPoint.fromXDR(Buffer.alloc(4)),
    contract: new Contract(id(1)).address().toScAddress(),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent,
    val: xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: null })),
  })
  const server = {
    getLedgerEntries: async () => ({ latestLedger: 1, entries: [{ val: xdr.LedgerEntryData.contractData(entry) }] }),
    getExternalRefWasmHash: async () => shared,
  }
  return new Chain(server as unknown as rpc.Server)
}

it('knows the code of a contract that has its own', async () => {
  expect(await running(xdr.ContractExecutable.contractExecutableWasm(Buffer.alloc(32, 7))).code(id(1))).toBe('07'.repeat(32))
})

it('knows the code that many contracts share, as it is right now', async () => {
  const owner = new Contract(id(2)).address().toScAddress()
  const shared = xdr.ContractExecutable.contractExecutableExternalRef(
    new xdr.ContractExecutableExternalRef({ executableOwner: owner, tag: 'amm.constant' }),
  )
  expect(await running(shared, Buffer.alloc(32, 8)).code(id(1))).toBe('08'.repeat(32))
  expect(await running(shared, Buffer.alloc(32, 9)).code(id(1))).toBe('09'.repeat(32))
})

it('says that a built-in token runs no code of its own', async () => {
  expect(await running(xdr.ContractExecutable.contractExecutableStellarAsset()).code(id(1))).toBeNull()
})
