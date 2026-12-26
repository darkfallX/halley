import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { TESTNET, connect } from '../src/index.ts'

/** A server on this computer that says which network it is, and writes down everything it is asked. */
async function serverOf(passphrase: string) {
  const asked: string[] = []
  const server = createServer((request, reply) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      const { id, method } = JSON.parse(body) as { id: number; method: string }
      asked.push(method)
      reply.setHeader('content-type', 'application/json')
      reply.end(JSON.stringify({ jsonrpc: '2.0', id, result: { passphrase, protocolVersion: '1' } }))
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const close = () => {
    server.closeAllConnections()
    server.close()
  }
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, close }
}

it('refuses a server of any other network, and asks it nothing more', async () => {
  for (const name of ['A made-up network ; January 2026', '', `${TESTNET.passphrase} `, TESTNET.passphrase.toLowerCase()]) {
    const { url, asked, close } = await serverOf(name)
    try {
      await expect(connect(url, 5_000)).rejects.toThrow(`refusing to run: connected to "${name}", not the test network`)
      expect(asked).toEqual(['getNetwork'])
    } finally {
      close()
    }
  }
})

it('takes a server of the test network', async () => {
  const { url, close } = await serverOf(TESTNET.passphrase)
  try {
    expect((await connect(url, 5_000)).server.serverURL.toString()).toContain(url)
  } finally {
    close()
  }
})
