/** Pays once, writing down each step like the real worker. Then it is killed wherever it was told to be. */
import { randomUUID } from 'node:crypto'
import { text } from 'node:stream/consumers'
import { openStore } from '@orbit/db'
import { TESTNET, address, call, connect, i128 } from '@orbit/stellar'
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk'

const job = JSON.parse(await text(process.stdin)) as {
  provider: string
  secret: string
  to: string
  token: string
  atoms: string
  folder: string
  die: 'never' | 'signed' | 'sent'
}
const [who, chain, store] = [Keypair.fromSecret(job.secret), await connect(job.provider), await openStore(job.folder)]
const me = who.publicKey()
const { id } = await store.createRun(randomUUID(), {
  network: TESTNET.name,
  actor: 'killed-worker',
  idempotencyKey: randomUUID(),
  route: 'PAY',
  params: { atoms: job.atoms },
  steps: ['pay'],
})
if (!(await store.claimRun(['PAY']))) throw new Error('its own job was not there')
for (const state of ['PLANNED', 'READY', 'RUNNING'] as const) await store.moveRun(id, state)
await store.moveStep(id, 0, 'OBSERVED')
await store.moveStep(id, 0, 'QUOTED')
// A dead worker keeps its hold on the account until the hold runs out. Nobody may pay from it before that.
let generation = await store.lease(me, id, 120)
while (generation === null) {
  await new Promise(done => setTimeout(done, 1_000))
  generation = await store.lease(me, id, 120)
}
const draft = await chain.simulate(me, call(job.token, 'transfer', address(me), address(job.to), i128(BigInt(job.atoms))))
for (const state of ['SIMULATED', 'POLICY_CHECKED', 'RESERVED'] as const) await store.moveStep(id, 0, state)
const signed = chain.sign(draft, who)
await store.moveStep(id, 0, 'AUTHORIZED')
await store.recordAttempt(id, 0, { network: TESTNET.name, hash: signed.hash, source: me, generation, validUntil: signed.validUntil })
await new Promise<void>(done => process.stdout.write(`hash ${signed.hash}\n`, () => done()))

const die = () => process.kill(process.pid, 'SIGKILL')
if (job.die === 'signed') die()
if (job.die === 'sent') {
  const { status } = await chain.server.sendTransaction(TransactionBuilder.fromXDR(signed.bytes, TESTNET.passphrase))
  if (status !== 'PENDING') throw new Error(`the network answered ${status}`)
  die()
}
const outcome = await chain.submit(signed)
await store.settleAttempt(id, 0, signed.hash, outcome.status, 'ledger' in outcome ? outcome.ledger : undefined)
await store.close()
process.exit(outcome.status === 'success' ? 0 : 3)
