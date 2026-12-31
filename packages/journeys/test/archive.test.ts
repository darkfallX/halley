import { afterEach, expect, it, vi } from 'vitest'
import { arcReceipt } from '../src/crossing.ts'

afterEach(() => vi.unstubAllGlobals())
const hash = `0x${'ab'.repeat(32)}` as const
const settled = {
  status: '0x1',
  blockNumber: '0x9',
  logs: [],
  transactionHash: hash,
  type: '0x2',
  transactionIndex: '0x0',
  gasUsed: '0x1',
  cumulativeGasUsed: '0x1',
  effectiveGasPrice: '0x1',
}
/** Arc's own server and the second one, each with what it still knows. */
function servers(own: object | null, second: object | null) {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const { host } = new URL(url instanceof Request ? url.url : url)
    const { id } = JSON.parse(String(init?.body ?? (await (url as Request).text()))) as { id: number }
    asked.push(host)
    return Response.json({ jsonrpc: '2.0', id, result: host.endsWith('arc.io') ? own : second })
  })
  return asked
}

it("finds a payment on Arc that Arc's own server has forgotten", async () => {
  const asked = servers(null, settled)
  expect(await arcReceipt(hash)).toMatchObject({ status: 'success', blockNumber: 9n })
  expect(asked).toEqual(['rpc.testnet.arc.io', 'arc-testnet.drpc.org'])
})
it('asks one server when that one knows, and says no only when neither does', async () => {
  const asked = servers(settled, null)
  expect(await arcReceipt(hash)).toMatchObject({ status: 'success' })
  expect(asked).toEqual(['rpc.testnet.arc.io'])
  servers(null, null)
  expect(await arcReceipt(hash)).toBeNull()
})
