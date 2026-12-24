import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { TESTNET, connect } from '../src/index.ts'

// On 24 Dec 2026 Stellar's test server gave blank answers for some seconds, and a lap in our 24-hour run was lost to it.
it.each([
  ['nothing at all', 200, ''],
  ['only "null"', 200, 'null'],
  ['an answer with nothing in it', 200, '{"jsonrpc":"2.0","id":1}'],
  ['that it is too busy', 503, 'try later'],
])('outlasts a server that says %s, five times in a row', async (_what, status, body) => {
  let asked = 0
  const server = createServer((request, reply) => {
    request.resume().on('end', () => {
      reply.setHeader('content-type', 'application/json')
      if (++asked <= 5) return reply.writeHead(status).end(body)
      reply.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { passphrase: TESTNET.passphrase, protocolVersion: '1' } }))
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await connect(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    expect(asked).toBe(6)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
