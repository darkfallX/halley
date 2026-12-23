/**
 * Drill: stop dead right after a payment is broadcast, before anything is written down.
 * Then run `pnpm orbit reconcile`, which must find the payment and never send another.
 */
import { readFile } from 'node:fs/promises'
import { openStore } from '@orbit/db'
import { openJudge, runLap, type Manifest } from '@orbit/routes'
import { Chain, connect, type Signed } from '@orbit/stellar'
import { TransactionBuilder } from '@stellar/stellar-sdk'
import { loadKeys } from './keys.ts'

class DoomedChain extends Chain {
  override async submit(signed: Signed): Promise<never> {
    const sent = await this.server.sendTransaction(TransactionBuilder.fromXDR(signed.bytes, manifest.passphrase))
    console.log(`broadcast ${signed.hash} (${sent.status}), now stopping dead`)
    process.exit(9)
  }
}

const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
const [keys, chain, store] = [await loadKeys(), await connect(), await openStore('.data/db')]
const judge = await openJudge(chain, manifest, keys.admin, 10_000_000n)
console.log(`account ${judge.publicKey()}`)
await runLap({
  chain: Object.assign(new DoomedChain(chain.server), { send: chain.send.bind(chain) }),
  store,
  manifest,
  judge,
  keepers: [keys.feeder1, keys.feeder2],
  atoms: 10_000_000n,
})
