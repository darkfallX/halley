import { type KeyObject, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Asset, Keypair, StrKey } from '@stellar/stellar-sdk'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { sealBundle } from '@orbit/evidence'
import { ROLES, type loadKeys, publicKeyOf } from '@orbit/keys'
import type { Chain } from '@orbit/stellar'
import { ORIGINAL, STEPS, isOurs, setUp, signerOf } from '../src/index.ts'

const newKeys = () => ({ ...Object.fromEntries(ROLES.map(r => [r, Keypair.random()])), evidence: generateKeyPairSync('ed25519').privateKey, arc: '0x' }) as unknown as Awaited<ReturnType<typeof loadKeys>>
const original = JSON.parse(await readFile(ORIGINAL, 'utf8'))
const sealed = (key: KeyObject) => sealBundle({ runId: 'one', network: 'testnet' }, { 'report.json': '{}' }, key)
let folder: string
let progress: string
beforeEach(async () => void (progress = join((folder = await mkdtemp(join(tmpdir(), 'halley-'))), 'progress.json')))
afterEach(() => rm(folder, { recursive: true }))

/** A network that only counts. It gives every new contract its own address, and can fail at one point. */
function network(failAt = Infinity) {
  let [sent, made] = [0, 0]
  const send = async () => {
    if (++sent === failAt) throw new Error('the line went dead')
    return { hash: `hash ${sent}`, value: StrKey.encodeContract(Buffer.alloc(32, ++made)) }
  }
  const pair = StrKey.encodeContract(Buffer.alloc(32, 200))
  const chain = { fund: async () => {}, send, sendClassic: send, read: async () => pair, code: async () => 'ab'.repeat(32) } as unknown as Chain
  return { chain, sent: () => sent }
}

it('makes everything once, and reports as many steps as it promised', async () => {
  const [keys, first] = [newKeys(), network()]
  let steps = 0
  const m = await setUp({ chain: first.chain, keys, stored: original.code, progress, onStep: (_name, _result, count) => (steps = count) })
  expect(steps).toBe(STEPS)
  expect(isOurs(m, keys)).toBe(true)
  expect(isOurs(original, keys)).toBe(false)
  expect(m.assets.ODUSD).toBe(new Asset('ODUSD', keys.issuer.publicKey()).contractId(m.passphrase))
  const contracts = [...Object.values(m.pools), ...m.feeds, m.policy, m.guard, m.registry, m.treasury, m.connected!.venue, m.connected!.agentLimit, ...m.connected!.feeds.out, ...m.connected!.feeds.home]
  expect(new Set(contracts).size).toBe(contracts.length)

  const second = network()
  expect({ ...(await setUp({ chain: second.chain, keys, stored: original.code, progress })), deployedAt: '' }).toEqual({ ...m, deployedAt: '' })
  expect(second.sent()).toBe(0)
})

it('goes on from where it stopped', async () => {
  const [keys, broken] = [newKeys(), network(9)]
  await expect(setUp({ chain: broken.chain, keys, stored: original.code, progress })).rejects.toThrow('the line went dead')
  await new Promise(done => setTimeout(done, 20)) // the steps beside the broken one still finish
  const whole = network()
  await setUp({ chain: whole.chain, keys, stored: original.code, progress })
  const fresh = network()
  await setUp({ chain: fresh.chain, keys: newKeys(), stored: original.code, progress: join(folder, 'other.json') })
  expect(whole.sent()).toBeLessThan(fresh.sent())
})

it('knows its own receipts from ours, and trusts nobody else', async () => {
  const [mine, stranger] = [newKeys().evidence, newKeys().evidence]
  const file = join(folder, 'lab.json')
  await writeFile(file, JSON.stringify({ ...original, evidenceKey: publicKeyOf(mine) }))
  expect((await signerOf(sealed(mine), file)).evidenceKey).toBe(publicKeyOf(mine))
  expect((await signerOf(sealed(stranger), file)).evidenceKey).toBe(original.evidenceKey)
  expect((await signerOf(sealed(mine), join(folder, 'none.json'))).evidenceKey).toBe(original.evidenceKey)
})
