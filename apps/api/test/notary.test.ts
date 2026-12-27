import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { type Store, openStore } from '@orbit/db'
import { isSignedForGood, lastingKey } from '@orbit/evidence'
import type { Chain } from '@orbit/stellar'
import { Keypair, scValToNative } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Notary, stampOf } from '../src/notary.ts'

let store: Store
beforeAll(async () => void (store = await openStore()), 60_000)
beforeEach(() => store.db.exec('truncate runs cascade'))
afterAll(() => store.close())

const CONTRACT = 'CBBTLJGXWZ27Y3NNYDEG35VTFP3NCYTOHVSJ6DQGAEPMJ3HYGDBBELP4'
const key = lastingKey(generateKeyPairSync('ed25519').privateKey)
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** A run that is over, with its receipt. */
async function finished(actor: string, manifest = `{"run":"${randomUUID()}"}`) {
  const id = randomUUID()
  await store.createRun(id, { network: 'testnet', actor, idempotencyKey: id, route: 'R01', params: {}, steps: ['out'] })
  await store.saveResult(id, {}, { 'manifest.json': manifest })
  return { id, receipt: sha256(manifest) }
}

/** Stellar, as far as the notary needs it. `ends` says how each transaction ends, in turn. */
function stellar({ known = null as number | null, ends = ['success'] as ('success' | 'failed' | 'expired')[] } = {}) {
  const sent: { hash: string; args: Buffer[]; saved: string | null }[] = []
  const chain = {
    sent,
    settled: new Map<string, string>(),
    read: async () => known && { ledger: known, at: 1n },
    simulate: async (_payer: string, operation: unknown) => operation,
    sign: (operation: unknown) => ({ hash: sha256(`tx ${sent.length} ${Math.random()}`), validUntil: 60, bytes: operation }),
    submit: async (signed: { hash: string; bytes: any }) => {
      const args = signed.bytes.body.invokeHostFunctionOp.hostFunction.invokeContract.args.map((a: any) => Buffer.from(scValToNative(a)))
      const { rows } = await store.db.query<{ tx: string }>('select tx from stamps where tx = $1', [signed.hash])
      sent.push({ hash: signed.hash, args, saved: rows[0]?.tx ?? null })
      return { status: ends.shift() ?? 'success', hash: signed.hash, ledger: 700 }
    },
    settle: async (hash: string) => ({ status: chain.settled.get(hash) ?? 'expired', hash, ledger: 650 }),
  }
  return chain
}
const notary = (chain: ReturnType<typeof stellar>) =>
  new Notary({ store, chain: chain as unknown as Chain, contract: CONTRACT, key, payer: Keypair.random() })

describe('the notary', () => {
  it('stamps the receipt of a trip once, with a signature that holds', async () => {
    const { id, receipt } = await finished('somebody')
    const chain = stellar()
    expect(await notary(chain).stampNext()).toBe(true)
    const [publicKey, stamped, signature] = chain.sent[0]!.args
    expect(publicKey!.equals(Buffer.from(key.publicKey))).toBe(true)
    expect(stamped!.toString('hex')).toBe(receipt)
    expect(isSignedForGood(receipt, signature!, key.publicKey)).toBe(true)
    expect(await store.stamps.of(id)).toMatchObject({ receipt, tx: chain.sent[0]!.hash, ledger: 700 })
    expect(await notary(chain).stampNext()).toBe(false)
    expect(chain.sent).toHaveLength(1)
  })
  it('writes the hash down before anything is sent', async () => {
    await finished('somebody')
    const chain = stellar()
    await notary(chain).stampNext()
    expect(chain.sent[0]!.saved).toBe(chain.sent[0]!.hash)
  })
  it('leaves the five-minute laps alone, and runs without a receipt', async () => {
    await finished('public-lap')
    await store.createRun(randomUUID(), { network: 'testnet', actor: 'a', idempotencyKey: 'x', route: 'R01', params: {}, steps: ['out'] })
    expect(await notary(stellar()).stampNext()).toBe(false)
  })
  it('takes the newest first, because somebody may be waiting for it', async () => {
    const old = await finished('somebody')
    await store.db.query(`update runs set created_at = now() - interval '1 hour' where id = $1`, [old.id])
    const fresh = await finished('somebody')
    const chain = stellar()
    await notary(chain).stampNext()
    await notary(chain).stampNext()
    expect(chain.sent.map(s => s.args[1]!.toString('hex'))).toEqual([fresh.receipt, old.receipt])
  })
  it('sends nothing for a receipt that is stamped already', async () => {
    const { id } = await finished('somebody')
    const chain = stellar({ known: 123 })
    await notary(chain).stampNext()
    expect(chain.sent).toHaveLength(0)
    expect(await store.stamps.of(id)).toMatchObject({ tx: null, ledger: 123 })
  })
  it('finds what a stopped server had sent, and does not send it again', async () => {
    const { id } = await finished('somebody')
    await store.stamps.next('public-lap')
    await store.stamps.sending(id, 'a'.repeat(64), 60)
    const chain = stellar()
    chain.settled.set('a'.repeat(64), 'success')
    await notary(chain).stampNext()
    expect(chain.sent).toHaveLength(0)
    expect(await store.stamps.of(id)).toMatchObject({ tx: 'a'.repeat(64), ledger: 650 })
  })
  it('sends nothing new while nobody can say what became of the last one', async () => {
    const { id } = await finished('somebody')
    await store.stamps.next('public-lap')
    await store.stamps.sending(id, 'b'.repeat(64), 60)
    const chain = { ...stellar(), settle: async () => Promise.reject(new Error('no contact')) }
    await expect(notary(chain).stampNext()).rejects.toThrow('no contact')
    expect(chain.sent).toHaveLength(0)
    expect(await store.stamps.of(id)).toMatchObject({ tx: 'b'.repeat(64), ledger: null })
  })
  it('tries again after a transaction that never landed', async () => {
    const { id } = await finished('somebody')
    const chain = stellar({ ends: ['expired', 'success'] })
    await expect(notary(chain).stampNext()).rejects.toThrow('expired')
    expect((await store.stamps.of(id))!.ledger).toBeNull()
    expect(await notary(chain).stampNext()).toBe(true)
    expect((await store.stamps.of(id))!.ledger).toBe(700)
  })
  it('says nothing about a stamp that is not there yet', () => {
    const row = { run_id: 'r', receipt: 'f'.repeat(64), tx: 'e'.repeat(64), valid_until: 60, ledger: null }
    const at = { contract: CONTRACT, signer: key.id }
    expect(stampOf(null, at)).toBeNull()
    expect(stampOf(row, at)).toBeNull()
    expect(stampOf({ ...row, ledger: 9 }, null)).toBeNull()
    expect(stampOf({ ...row, ledger: 9 }, at)).toEqual({ ...at, receipt: row.receipt, tx: row.tx, ledger: 9 })
  })
})
