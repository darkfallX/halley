import { readFile, readdir } from 'node:fs/promises'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import {
  type TransferEvent,
  addressToField,
  buildTransferWitness,
  generateKeys,
  hexToBytes,
  pointFromBytes,
  pointToBytes,
} from 'stellar-confidential-token-sdk'
import { expect, it, vi } from 'vitest'
import { CHECKING_KEYS, PrivateToken, PrivateWallet, Reader, newAuditor, patiently } from '../src/index.ts'

const id = StrKey.encodeContract(Buffer.alloc(32, 7))
const token = new PrivateToken({ id, rpc: 'http://127.0.0.1:1', passphrase: 'Test SDF Network ; September 2015', since: 1, seen: () => 0 })
const holder = () => new PrivateWallet(token, Keypair.random().publicKey())

/** What Stellar would announce for a payment of this much, made with the library's own maths. */
function announced(amount: bigint, auditor: string) {
  const [from, to] = [generateKeys(addressToField(id)), generateKeys(addressToField(id))]
  const k = pointFromBytes(hexToBytes(auditor))
  const { payload } = buildTransferWitness({ keys: from, v: 100n, r: 5n, amount, pvkB: to.PVK, kAudR: k, kAudS: k })
  return { type: 'transfer', ...payload } as unknown as TransferEvent
}

// The maths is slow the first time, above all on a busy computer.
vi.setConfig({ testTimeout: 60_000 })

it('lets the named auditor read the amount, and nobody else', () => {
  const [ours, stranger] = [newAuditor(), newAuditor()]
  const seen = announced(42n, ours.publicKey)
  expect(token.audit(ours.secret, seen)).toBe(42n)
  expect(token.audit(stranger.secret, seen)).toBeNull()
  expect(holder().guess(seen)).not.toBe(42n)
})

it('gives every payment its own disguise, so equal amounts do not look equal', () => {
  const { publicKey } = newAuditor()
  const [a, b] = [announced(42n, publicKey), announced(42n, publicKey)] as unknown as Record<string, unknown>[]
  const plain = (v: unknown) => (typeof v === 'bigint' ? v.toString() : Buffer.from(pointToBytes(v as never)).toString('hex'))
  for (const key of Object.keys(a!).filter(k => k !== 'type')) expect(plain(a![key]), key).not.toBe(plain(b![key]))
})

it('hands back plain text for Halley to send, and never signs or sends by itself', async () => {
  const me = holder()
  const call = await me.putIn(10n) // the provider in this test does not exist, so sending would fail
  expect([call.method, call.args.length]).toEqual(['deposit', 3])
  expect((await me.collect()).method).toBe('merge')
})

it('asks a new question every time', () => {
  const reader = new Reader()
  const [first, second] = [reader.request, reader.asksAgain().request]
  expect(second.pR).toEqual(first.pR)
  expect(second.nu).not.toBe(first.nu)
  expect(new Reader(first).request).toMatchObject({ nu: first.nu })
  expect(new Reader(first).request.pR).not.toEqual(first.pR)
})

it('waits for a provider that lags, and gives up on one that is broken', async () => {
  let ledger = 0
  expect(
    await patiently(
      async () => ++ledger,
      n => n >= 4,
      0,
    ),
  ).toBe(4)
  let tries = 0
  await expect(
    patiently(
      async () => {
        tries++
        throw new Error('down')
      },
      () => true,
      0,
    ),
  ).rejects.toThrow('down')
  expect(tries).toBe(5)
  await expect(
    patiently(
      async () => 1,
      () => false,
      0,
    ),
  ).rejects.toThrow('stuck')
})

it('reaches the network through the same fetch as the rest of Halley', async () => {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    asked.push(request.url)
    throw new TypeError('no connection')
  })
  const id = StrKey.encodeContract(Buffer.alloc(32, 1))
  const { client } = new PrivateToken({ id, rpc: 'https://stellar.test/', passphrase: 'a test', since: 1, seen: () => 1 })
  await expect(client.confidentialBalanceAt(Keypair.random().publicKey())).rejects.toThrow()
  vi.unstubAllGlobals()
  expect(asked[0]).toBe('https://stellar.test/')
})

it('uses the same three rules that OpenZeppelin published', () => {
  expect(CHECKING_KEYS.map(k => `${k.number} ${k.name} ${k.sha256.slice(0, 12)}`)).toEqual([
    '0 Register f994f89b761f',
    '1 Withdraw 9af904154ad8',
    '2 Transfer cd77164631a3',
  ])
})

it('stays apart: only the private trip may use it', async () => {
  const users: string[] = []
  for (const root of ['packages', 'apps'])
    for (const name of await readdir(root))
      for (const file of await readdir(`${root}/${name}/src`))
        if (file.endsWith('.ts') && /@orbit\/private|confidential-token-sdk/.test(await readFile(`${root}/${name}/src/${file}`, 'utf8')))
          users.push(`${name}/src/${file}`)
  expect(users.sort()).toEqual(['journeys/src/privacy.ts', 'private/src/index.ts'])
})
