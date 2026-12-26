import { generateKeyPairSync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Keypair } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { type Store, openStore } from '@orbit/db'
import { verifyBundle } from '@orbit/evidence'
import { publicKeyOf } from '@orbit/keys'
import { type Homecoming, R01_STEPS, type bringHome } from '@orbit/routes'
import { bringAllHome } from '../src/homecoming.ts'

let store: Store
beforeAll(async () => {
  store = await openStore()
}, 60_000)
afterAll(() => store.close())

/** A lap that our server left while its dollar was away. */
async function strand(id: string) {
  await store.createRun(id, { network: 'testnet', actor: 'someone', idempotencyKey: id, route: 'R01', params: {}, steps: R01_STEPS })
  await store.moveRun(id, 'VALIDATING')
  await store.moveRun(id, 'PLANNED', { label: id, account: `account of ${id}` })
  for (const to of ['READY', 'RUNNING', 'RECONCILING', 'RECOVERY_REQUIRED'] as const) await store.moveRun(id, to)
}

it('goes through every dollar that is away, signs a receipt for each, and does not let one hold up the others', async () => {
  for (const id of ['breaks', 'refused', 'gets home']) await strand(id)
  const [evidence, admin, log] = [generateKeyPairSync('ed25519').privateKey, Keypair.random(), vi.spyOn(console, 'log').mockReturnValue()]
  const broken = vi.spyOn(console, 'error').mockReturnValue()
  const tried: string[] = []
  const bring = async ({ id, master }: Parameters<typeof bringHome>[0]): Promise<Homecoming> => {
    tried.push(id)
    expect(master).toBe(admin)
    if (id === 'breaks') throw new Error('the disk is full')
    if (id === 'refused') return { id, home: false, why: 'it would lose too much' }
    return { id, home: true, why: 'The dollar came home all the same', report: { runId: id } as NonNullable<Homecoming['report']> }
  }
  const manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
  const o = { store, keys: { admin, evidence }, manifest, stopping: () => false } as unknown as Parameters<typeof bringAllHome>[0]
  await bringAllHome(o, bring)
  expect(tried).toEqual(['breaks', 'refused', 'gets home'])
  expect(broken.mock.calls[0]!.join(' ')).toContain('the disk is full')
  expect(log.mock.calls.flat()).toEqual([
    'lap refused: its dollar is still away, because it would lose too much',
    'lap gets home: The dollar came home all the same',
  ])
  expect((await store.run('gets home'))!.report).toEqual({ runId: 'gets home' })
  expect(verifyBundle((await store.bundle('gets home'))!, publicKeyOf(evidence)).signer).toBe('verified')
  expect((await store.run('refused'))!.report).toBeNull()

  // The server is stopping, so nothing new begins.
  tried.length = 0
  await bringAllHome({ ...o, stopping: () => true }, bring)
  expect(tried).toEqual([])
  vi.restoreAllMocks()
})
