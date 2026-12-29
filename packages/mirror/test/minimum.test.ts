import { readFile } from 'node:fs/promises'
import { CannotRead, Halley, type PriceNow, REAL_LOSS, protectedBy, raiseMinimum, swapInside } from '@orbit/sdk'
import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Memo,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk'
import { describe, expect, it, vi } from 'vitest'
import type { Watch } from '../src/index.ts'

const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
const real = (JSON.parse(await readFile('evidence/swaps/2026-12-24.json', 'utf8')) as { transaction: { envelope_xdr: string } }).transaction
  .envelope_xdr
const me = Keypair.random()
const { USDC, EURC, XLM } = watch.assets
const coin = (code: 'USDC' | 'EURC') => new Asset(code, watch.assets[code].issuer!)
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' })
const u128 = (n: bigint) => nativeToScVal(n, { type: 'u128' })
const at = (id: string) => new Address(id).toScVal()

const written = (envelope: string) => JSON.parse(JSON.stringify(xdr.TransactionEnvelope.fromXDR(envelope, 'base64').toJSON())) as unknown
/** Every single value in there, with the way to it. */
const flat = (part: unknown, way = ''): string[] =>
  part && typeof part === 'object' ? Object.entries(part).flatMap(([name, inside]) => flat(inside, `${way}/${name}`)) : [`${way}=${part}`]
const inner = (envelope: string) => {
  const all = written(envelope) as { tx_fee_bump?: { tx: { inner_tx: { tx: object } } }; tx?: object }
  return { ...(all.tx_fee_bump?.tx.inner_tx.tx ?? all.tx), signatures: [] }
}
/** What Stellar's own library says is different between the two. */
const changed = (before: string, after: string) => {
  const [a, b] = [flat(inner(before)), flat(inner(after))]
  expect(a.length).toBe(b.length)
  return a.flatMap((line, i) => (line === b[i] ? [] : [`${line} -> ${b[i]!.split('=')[1]}`]))
}

function payment(operation: xdr.Operation, change: (b: TransactionBuilder) => void = () => {}) {
  const builder = new TransactionBuilder(new Account(me.publicKey(), '41'), { fee: '100', networkPassphrase: Networks.PUBLIC })
    .addOperation(operation)
    .setTimeout(60)
  change(builder)
  return builder.build()
}
const classic = (destMin = '387') =>
  Operation.pathPaymentStrictSend({
    sendAsset: coin('EURC'),
    sendAmount: '383.8130228',
    destination: me.publicKey(),
    destAsset: coin('USDC'),
    destMin,
    path: [Asset.native()],
  })
const now = Date.parse('2026-12-29T10:00:00Z')
const price = (note = 'USDC 1.0000000 EURC 1.0672000 XLM 0.1103000'): PriceNow => ({
  note,
  tx: 'a',
  at: new Date(now - 30_000).toISOString(),
  validUntil: new Date(now + 60_000).toISOString(),
})

describe('raising the least of a swap', () => {
  it('knows the same coins and exchanges as the watcher of the real network', () => {
    for (const [from, to, code] of [
      [EURC, USDC, ['EURC', 'USDC']],
      [XLM, EURC, ['XLM', 'EURC']],
    ] as const) {
      const call = new Contract(watch.swaps.Soroswap.id).call(
        'swap_exact_tokens_for_tokens',
        i128(5n),
        i128(4n),
        xdr.ScVal.scvVec([at(from.contract), at(to.contract)]),
        at(me.publicKey()),
        nativeToScVal(9, { type: 'u64' }),
      )
      expect(swapInside(payment(call).toXDR())).toMatchObject({ place: 'Soroswap', from: code[0], to: code[1], paid: '5', minimum: '4' })
    }
    const way = xdr.ScVal.scvVec([
      xdr.ScVal.scvVec([xdr.ScVal.scvVec([at(EURC.contract)]), xdr.ScVal.scvBytes(Buffer.alloc(32)), at(USDC.contract)]),
    ])
    const chained = new Contract(watch.swaps.Aquarius.id).call(
      'swap_chained',
      at(me.publicKey()),
      way,
      at(EURC.contract),
      u128(7n),
      u128(6n),
    )
    // What Aquarius's own site sends today: one swap over several ways at once.
    const parts = xdr.ScVal.scvVec([xdr.ScVal.scvVec([xdr.ScVal.scvVec([way, nativeToScVal(10_000, { type: 'u32' })])])])
    const split = new Contract(watch.swaps.Aquarius.id).call(
      'swap_split',
      at(me.publicKey()),
      parts,
      at(EURC.contract),
      at(USDC.contract),
      u128(7n),
      u128(6n),
    )
    for (const call of [chained, split])
      expect(swapInside(payment(call).toXDR())).toEqual({
        place: 'Aquarius',
        from: 'EURC',
        to: 'USDC',
        paid: '7',
        minimum: '6',
        signed: false,
      })
  })

  it('changes nothing in the real swap of 24 December but the least, in both places where it stands', () => {
    expect(swapInside(real)).toEqual({
      place: 'Soroswap',
      from: REAL_LOSS.from,
      to: REAL_LOSS.to,
      paid: REAL_LOSS.paid,
      minimum: REAL_LOSS.minimum,
      signed: true,
    })
    const raised = raiseMinimum(real, 4_075_785_412n)
    const lines = changed(real, raised)
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(line).toMatch(new RegExp(`i128=${REAL_LOSS.minimum} -> 4075785412$`))
    expect(swapInside(raised)).toMatchObject({ minimum: '4075785412', signed: false })
  })

  it("does the same for a swap on Stellar's own exchange, whatever else the payment carries", () => {
    const carries: ((b: TransactionBuilder) => void)[] = [
      () => {},
      b => b.addMemo(Memo.text('rent')),
      b => b.addMemo(Memo.id('12')),
      b => b.addMemo(Memo.hash(Buffer.alloc(32, 7))),
      b => b.setMinAccountSequence('3').setLedgerbounds(1, 9).setMinAccountSequenceAge(4n).setMinAccountSequenceLedgerGap(2),
      b => b.setExtraSigners([me.publicKey()]),
    ]
    for (const change of carries) {
      const tx = payment(classic(), change)
      const before = tx.toXDR()
      expect(changed(before, raiseMinimum(before, 4_075_785_412n))).toEqual([expect.stringMatching(/dest_min=3870000000 -> 4075785412$/)])
      tx.sign(me)
      expect(swapInside(tx.toXDR())).toMatchObject({ signed: true, place: "Stellar's own exchange", paid: REAL_LOSS.paid })
      expect(changed(before, raiseMinimum(tx.toXDR(), 4_075_785_412n))).toHaveLength(1)
    }
  })

  it('never lowers a least, and gives back the same text when there is nothing to raise', () => {
    const tx = payment(classic('409')).toXDR()
    expect(raiseMinimum(tx, 1n)).toBe(tx)
    expect(protectedBy(price(), tx, 0.5, now)).toMatchObject({ answer: 'fair already', transaction: tx, minimum: '4090000000' })
  })

  it('asks for what the money is worth now, less the little that may be lost', () => {
    const tx = payment(classic()).toXDR()
    const seen = protectedBy(price(), tx, 0.5, now)
    // 383.8130228 euros at 1.0672 are 409.6052579 dollars. Half a percent less is 407.5572316.
    expect(seen).toMatchObject({ answer: 'raised', fair: '4096052579', minimum: '4075572316', swap: { minimum: '3870000000' } })
    expect(swapInside(seen.transaction).minimum).toBe('4075572316')
  })

  it('changes nothing when it cannot be certain, and says why', () => {
    const other = payment(Operation.payment({ destination: me.publicKey(), asset: Asset.native(), amount: '1' })).toXDR()
    const two = payment(classic(), b => b.addOperation(classic())).toXDR()
    const stranger = payment(new Contract(watch.contracts.blendPool.id).call('swap', i128(1n))).toXDR()
    const unknownCoin = payment(
      Operation.pathPaymentStrictSend({
        sendAsset: new Asset('EURC', me.publicKey()),
        sendAmount: '1',
        destination: me.publicKey(),
        destAsset: coin('USDC'),
        destMin: '1',
        path: [],
      }),
    ).toXDR()
    for (const bad of [other, two, stranger, unknownCoin, 'hello', '', 'AAAA', real.slice(0, 400), `${real.slice(0, -4)}AAAAAAAA`]) {
      expect(() => swapInside(bad), bad.slice(0, 40)).toThrow(CannotRead)
      expect(protectedBy(price(), bad, 0.5, now)).toMatchObject({ answer: 'cannot tell', transaction: bad, minimum: null })
    }
    for (const text of ['hello', '', me.publicKey()]) expect(() => swapInside(text)).toThrow('it is not a Stellar payment')
    const tx = payment(classic()).toXDR()
    for (const [old, why] of [
      [{ ...price(), validUntil: new Date(now - 1).toISOString() }, 'too old'],
      [price('USDC 1.0000000 EURC ? XLM 0.1103000'), 'do not agree'],
    ] as const)
      expect(protectedBy(old, tx, 0.5, now)).toMatchObject({
        answer: 'cannot tell',
        transaction: tx,
        why: expect.stringContaining(why) as string,
      })
    expect(() => protectedBy(price(), tx, 40, now)).toThrow(RangeError)
  })

  it('asks for a price only when there is a swap to raise, and lives with a server that is silent', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      throw new Error('silent')
    })
    const halley = new Halley('http://halley.test')
    const plain = payment(Operation.payment({ destination: me.publicKey(), asset: Asset.native(), amount: '1' })).toXDR()
    expect(await halley.protect(plain)).toMatchObject({ answer: 'cannot tell', transaction: plain })
    expect(asked).toEqual([])
    const swap = payment(classic()).toXDR()
    expect(await halley.protect(swap)).toMatchObject({
      answer: 'cannot tell',
      transaction: swap,
      why: 'There is no fresh price right now.',
    })
    expect(asked).toEqual(['http://halley.test/v1/price'])
    vi.unstubAllGlobals()
  })

  it('leaves alone what somebody signed inside, because a change would break it', () => {
    const args = [i128(5n), i128(4n), xdr.ScVal.scvVec([at(EURC.contract), at(USDC.contract)]), at(me.publicKey()), i128(9n)]
    const swap = new xdr.InvokeContractArgs({
      contractAddress: new Address(watch.swaps.Soroswap.id).toScAddress(),
      functionName: 'swap_exact_tokens_for_tokens',
      args,
    })
    const by = (signature: xdr.ScVal, credentials?: xdr.SorobanCredentials) =>
      payment(
        Operation.invokeHostFunction({
          func: xdr.HostFunction.hostFunctionTypeInvokeContract(swap),
          auth: [
            new xdr.SorobanAuthorizationEntry({
              credentials:
                credentials ??
                xdr.SorobanCredentials.sorobanCredentialsAddress(
                  new xdr.SorobanAddressCredentials({
                    address: new Address(me.publicKey()).toScAddress(),
                    nonce: 1n,
                    signatureExpirationLedger: 9,
                    signature,
                  }),
                ),
              rootInvocation: new xdr.SorobanAuthorizedInvocation({
                function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(swap),
                subInvocations: [],
              }),
            }),
          ],
        }),
        b => b.setSorobanData(new SorobanDataBuilder().build()),
      ).toXDR()
    const nobody = xdr.ScVal.scvVoid()
    for (const open of [by(nobody), by(nobody, xdr.SorobanCredentials.sorobanCredentialsSourceAccount())])
      expect(changed(open, raiseMinimum(open, 5n))).toHaveLength(2)
    const done = by(xdr.ScVal.scvBytes(Buffer.alloc(64, 1)))
    expect(swapInside(done).signed).toBe(true)
    expect(() => raiseMinimum(done, 5n)).toThrow('signed already')
  })
})
