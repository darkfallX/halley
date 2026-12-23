/**
 * Drill: stop dead right after a payment is broadcast, before anything is written down.
 * Then run `pnpm orbit reconcile`, which must find the payment and never send another.
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { openStore } from '@orbit/db'
import { loadKeys } from '@orbit/keys'
import { FeedKeeper, R01_STEPS, openAccount, runLap, type Manifest } from '@orbit/routes'
import { Chain, connect, type Signed } from '@orbit/stellar'
import { TransactionBuilder } from '@stellar/stellar-sdk'

class DoomedChain extends Chain {
  override async submit(signed: Signed): Promise<never> {
    const sent = await this.server.sendTransaction(TransactionBuilder.fromXDR(signed.bytes, manifest.passphrase))
    console.log(`broadcast ${signed.hash} (${sent.status}), now stopping dead`)
    process.exit(9)
  }
}

const manifest: Manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
const [keys, chain, store] = [await loadKeys(), await connect(), await openStore('.data/db')]
const account = await openAccount(chain, manifest, keys.admin, 10_000_000n)
console.log(`account ${account.publicKey()}`)
await store.createRun(randomUUID(), { network: 'testnet', actor: 'crash-drill', idempotencyKey: randomUUID(), route: 'R01', params: { atoms: '10000000' }, steps: R01_STEPS })
const run = await store.claimRun(['R01'])
const feeds = new FeedKeeper(chain, manifest, [keys.feeder1, keys.feeder2])
await runLap({ chain: new DoomedChain(chain.server), store, manifest, feeds, account, id: run!.id, atoms: 10_000_000n })
