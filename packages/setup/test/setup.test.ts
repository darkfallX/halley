import { type KeyObject, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Asset, Keypair, StrKey } from '@stellar/stellar-sdk'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { sealBundle } from '@orbit/evidence'
import { ROLES, type loadKeys, publicKeyOf } from '@orbit/keys'
import type { Chain } from '@orbit/stellar'
import { ORIGINAL, PUBLIC, STEPS, isOurs, setAside, setUp, signerOf, wasWiped } from '../src/index.ts'

const newKeys = () =>
  ({
    ...Object.fromEntries(ROLES.map(r => [r, Keypair.random()])),
    evidence: generateKeyPairSync('ed25519').privateKey,
    arc: '0x',
  }) as unknown as Awaited<ReturnType<typeof loadKeys>>
const original = JSON.parse(await readFile(ORIGINAL, 'utf8'))
const sealed = (key: KeyObject) => sealBundle({ runId: 'one', network: 'testnet' }, { 'report.json': '{}' }, key)
let folder: string
let progress: string
beforeEach(async () => void (progress = join((folder = await mkdtemp(join(tmpdir(), 'halley-'))), 'progress.json')))
afterEach(() => rm(folder, { recursive: true }))

/** A network that only counts. It gives every new contract its own address, and can fail at one point. */
function network(failAt = Infinity, has = { code: true, soroswap: true }) {
  let [sent, made] = [0, 0]
  const send = async () => {
    if (++sent === failAt) throw new Error('the line went dead')
    return { hash: `hash ${sent}`, value: StrKey.encodeContract(Buffer.alloc(32, ++made)) }
  }
  const pair = StrKey.encodeContract(Buffer.alloc(32, 200))
  const chain = {
    fund: async () => {},
    send,
    sendClassic: send,
    read: async () => pair,
    code: async () => (has.soroswap ? 'ab'.repeat(32) : null),
    hasCode: async () => has.code,
  } as unknown as Chain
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
  const contracts = [
    ...Object.values(m.pools),
    ...m.feeds,
    m.policy,
    m.guard,
    m.registry,
    m.treasury,
    m.connected!.venue,
    m.connected!.agentLimit,
    ...m.connected!.feeds.out,
    ...m.connected!.feeds.home,
  ]
  expect(new Set(contracts).size).toBe(contracts.length)

  const second = network()
  expect({ ...(await setUp({ chain: second.chain, keys, stored: original.code, progress })), deployedAt: '' }).toEqual({
    ...m,
    deployedAt: '',
  })
  expect(second.sent()).toBe(0)
})

it('puts our code back after Stellar has wiped its test network, even while Soroswap is still missing', async () => {
  const [usual, wiped] = [network(), network(Infinity, { code: false, soroswap: false })]
  await setUp({ chain: usual.chain, keys: newKeys(), stored: original.code, progress: join(folder, 'usual.json') })
  const m = await setUp({ chain: wiped.chain, keys: newKeys(), stored: original.code, progress })
  expect(m.connected).toBeUndefined()
  // Eleven pieces of code more, and seven things less: five contracts and two rules that only Soroswap needs.
  expect(wiped.sent()).toBe(usual.sent() + 11 - 7)
})

it('knows a wiped network from a slow provider, and keeps the old records', async () => {
  const at = (ledger: number) => ({ ledger: async () => ledger }) as unknown as Chain
  expect(await wasWiped(at(500), 6_000_000)).toBe(true)
  expect(await wasWiped(at(5_999_990), 6_000_000)).toBe(false)
  expect(await wasWiped(at(500), null)).toBe(false)
  await writeFile(join(folder, 'lab.json'), 'old addresses')
  expect(await setAside(folder)).toEqual(['lab.json'])
  const [kept] = (await readdir(folder)).filter(name => name.startsWith('lab.json.wiped-'))
  expect(await readFile(join(folder, kept!), 'utf8')).toBe('old addresses')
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

it('knows a receipt from the public link, which signs with a key of its own', async () => {
  const flown = 'evidence/orbits/42498130-6053-4070-ac0b-f1ac444034f9'
  const names = (await readdir(flown, { withFileTypes: true })).filter(e => e.isFile()).map(e => e.name)
  const files = Object.fromEntries(await Promise.all(names.map(async n => [n, await readFile(join(flown, n), 'utf8')] as const)))
  const signer = await signerOf(files, join(folder, 'none.json'))
  expect(signer).toEqual(JSON.parse(await readFile(PUBLIC, 'utf8')))
  expect(signer.evidenceKey).not.toBe(original.evidenceKey)
})
