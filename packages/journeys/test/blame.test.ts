import { afterEach, expect, it, vi } from 'vitest'
import { Chain, Refused, i128, list } from '@orbit/stellar'
import type { Transaction, rpc } from '@stellar/stellar-sdk'
import { HttpRequestError, TimeoutError } from 'viem'
import { generatePrivateKey } from 'viem/accounts'
import { refusal } from '../src/bridge.ts'
import { ARC, sendOnArc } from '../src/crossing.ts'
import { SOROSWAP, guarded, twoPrices } from '../src/liquidity.ts'
import { plainError } from '../src/trip.ts'

afterEach(() => vi.unstubAllGlobals())
const [url, body] = ['https://rpc.testnet.arc.io', { method: 'eth_sendRawTransaction', params: [`0x${'ab'.repeat(400)}`] }]

it("takes our guard's no as a no only when it came in time", async () => {
  const said = (code: number, by = 'GUARD') => guarded('GUARD', Promise.reject(new Refused(`code ${code}`, code, by))).catch(e => e)
  expect(await said(14)).toEqual(new Refused('our guard stopped the trade: it would lose too much', 14, 'GUARD'))
  // Our prices were too old by then. That is about us, so it is no refusal.
  for (const code of [1, 12]) expect([code, (await said(code)) instanceof Refused]).toEqual([code, false])
  // Another contract's number is left as it is.
  expect((await said(12, 'SOROSWAP')).message).toBe('code 12')
  expect(await guarded('GUARD', Promise.resolve('fine'))).toBe('fine')
})

it("never takes a stranger's trade for a wrong price of ours", async () => {
  // It happened on 25 December 2026. Somebody traded in Soroswap's pool, and only one of two servers knew it yet.
  const price: Record<number, bigint> = { 1: 22_515_154n, 2: 22_515_362n }
  const [GUARD, AMOUNT] = [SOROSWAP.factory, 10_000_000n]
  const ask = (ledgers: number[], wrong = 0n) => {
    const simulateTransaction = async (tx: Transaction) => {
      const [ledger, question] = [ledgers.shift()!, Buffer.from(tx.toXDR(), 'base64').toString('latin1')]
      const said = question.includes('router_get_amounts_out') ? list([i128(AMOUNT), i128(price[ledger]!)]) : i128(price[ledger]! + wrong)
      return { latestLedger: ledger, result: { retval: said } }
    }
    return twoPrices(new Chain({ simulateTransaction } as unknown as rpc.Server), GUARD, AMOUNT)
  }
  const [mixed, twice] = [
    [1, 2, 2, 2],
    [2, 1, 1, 2, 1, 1],
  ]
  expect(await ask(mixed)).toEqual([price[2], price[2]])
  expect(await ask(twice)).toEqual([price[1], price[1]])
  expect([mixed, twice]).toEqual([[], []])
  // A price of ours that is really wrong still shows.
  expect(await ask([1, 1], 1n)).toEqual([price[1], price[1]! + 1n])
})

it('never takes silence for a no, and says in a few words who was silent', async () => {
  const lost = new HttpRequestError({ url, body, details: 'fetch failed' })
  const slow = new TimeoutError({ url, body })
  for (const silence of [lost, slow, new TypeError('fetch failed')])
    await expect(refusal(() => Promise.reject(silence))).rejects.toBe(silence)
  expect(plainError(lost)).toBe("Arc's test server gave no usable answer (fetch failed)")
  expect(plainError(slow)).toBe("Arc's test server gave no usable answer (The request timed out.)")
  expect(plainError(new Error('it failed (502): <html><body>Bad gateway</body></html>'))).toBe('it failed (502)')
  expect(await refusal(() => Promise.reject(new Refused('the contract refused with code 6908', 6908)))).toContain('6908')
  expect(await refusal(async () => 'yes')).toBeNull()
})

const receipt = {
  status: '0x1',
  blockNumber: '0x10',
  logs: [],
  transactionHash: '0x1',
  type: '0x2',
  transactionIndex: '0x0',
  gasUsed: '0x1',
  cumulativeGasUsed: '0x1',
  effectiveGasPrice: '0x1',
}
const answers: Record<string, unknown> = {
  eth_getTransactionCount: '0x1',
  eth_estimateGas: '0x5208',
  eth_maxPriorityFeePerGas: '0x1',
  eth_blockNumber: '0x10',
  eth_getBlockByNumber: { number: '0x10', baseFeePerGas: '0x1', transactions: [] },
  eth_getTransactionReceipt: receipt,
}
/** Sends one payment to an Arc that says these things to it, one after the other. */
async function payOnArc(...said: (Error | string)[]) {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (_: unknown, init: RequestInit) => {
    const { id, method } = JSON.parse(String(init.body)) as { id: number; method: string }
    asked.push(method)
    const reply = (rest: object) => new Response(JSON.stringify({ jsonrpc: '2.0', id, ...rest }))
    if (method in answers) return reply({ result: answers[method] })
    if (method !== 'eth_sendRawTransaction') return reply({ error: { code: -32601, message: 'there is no such method' } })
    const next = said.shift()
    if (next instanceof Error) throw next
    return reply(next ? { error: { code: -32000, message: next } } : { result: '0x1' })
  })
  let saved = ''
  const tx = await sendOnArc(generatePrivateKey(), ARC.usdc, '0x', async hash => void (saved = hash)).catch((error: Error) => error)
  const count = (method: string) => asked.filter(a => a === method).length
  return { tx, saved, sends: count('eth_sendRawTransaction'), looked: count('eth_getTransactionReceipt') }
}

it("believes Arc's own record when the answer to sending was lost", async () => {
  // Arc takes the first one, but we never hear of it. Asked again, it only says that it has it.
  const { tx, saved, sends } = await payOnArc(new TypeError('fetch failed'), 'already known')
  expect(tx).toMatchObject({ ok: true, hash: saved, ledger: 16 })
  expect(sends).toBe(2)
})

it('passes on a clear no from Arc at once', async () => {
  const { tx, sends, looked } = await payOnArc('insufficient funds for gas')
  expect(plainError(tx)).toContain('insufficient funds for gas')
  expect([sends, looked]).toEqual([1, 0])
})
