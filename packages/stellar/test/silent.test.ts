import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { TESTNET, connect } from '../src/index.ts'

/** Answers the first question, then keeps quiet for as many as it is told, then answers again. */
async function quietFor(questions: number) {
  let asked = 0
  const server = createServer((request, reply) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      if (++asked > 1 && asked <= questions + 1) return // keeps the line open
      // The library also wants the ledger's own record, so we ask something simpler.
      const { method } = JSON.parse(body)
      const result =
        method === 'getNetwork'
          ? { passphrase: TESTNET.passphrase, protocolVersion: '1' }
          : { status: 'NOT_FOUND', latestLedger: 7, latestLedgerCloseTime: '2000000000', oldestLedger: 1, oldestLedgerCloseTime: '1' }
      reply.setHeader('content-type', 'application/json')
      reply.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server, asked: () => asked }
}

// Two laps in our 24-hour run were dropped after four questions without a reply, while our internet kept failing.
it('keeps asking through a long silence instead of dropping the lap', async () => {
  const { url, server, asked } = await quietFor(6)
  try {
    const chain = await connect(url, 1_500)
    expect(await chain.settle('ab'.repeat(32), 1_900_000_000)).toMatchObject({ status: 'expired' })
    expect(asked()).toBe(8)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}, 60_000)

it('asks again when a server takes the question and never answers', async () => {
  let asked = 0
  const server = createServer((request, reply) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      if (++asked === 1) return // says nothing, and keeps the line open
      reply.setHeader('content-type', 'application/json')
      reply.end(
        JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(body).id, result: { passphrase: TESTNET.passphrase, protocolVersion: '1' } }),
      )
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await connect(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 1_500)
    expect(asked).toBe(2)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
