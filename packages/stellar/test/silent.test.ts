import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { TESTNET, connect } from '../src/index.ts'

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
