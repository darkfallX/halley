import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { rpc } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import { ending, patient } from '../src/index.ts'

const lost = (cause?: object) => Object.assign(new TypeError('fetch failed'), { cause })
const offline = lost({ code: 'ENOTFOUND', syscall: 'getaddrinfo' })
const cutOff = lost({ code: 'ECONNRESET', syscall: 'read' })

/** Fails as told, then answers. Counts how often it was asked. */
function flaky(...failures: Error[]) {
  const seen: string[] = []
  const ask = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push(input instanceof Request ? await input.text() : String(init?.body ?? ''))
    const failure = failures.shift()
    if (failure) throw failure
    return new Response('hello')
  }) as typeof fetch
  return { ask, seen }
}
const quick = { waitMs: 1, forMs: 500 }
const post = { method: 'POST', body: 'pay' }

it('waits out a lost connection, and sends the same thing again', async () => {
  const { ask, seen } = flaky(offline, offline, lost({ code: 'UND_ERR_CONNECT_TIMEOUT' }))
  expect(await (await patient(ask, quick)('https://a.example/', post)).text()).toBe('hello')
  expect(seen).toEqual(['pay', 'pay', 'pay', 'pay'])
})
// Node's `fetch` waited for ever here, and a trial on our server with it. Nobody else could start one.
it('stops waiting when an answer breaks off half way and the time is up', async () => {
  const half = async () => new Response(new ReadableStream({ start: to => to.enqueue(new TextEncoder().encode('hel')) }))
  for (const ask of [ending(half as typeof fetch), patient(half as typeof fetch, quick)])
    await expect(ask('https://a.example/', { signal: AbortSignal.timeout(50) })).rejects.toMatchObject({ name: 'TimeoutError' })
})
// Stellar's library, left alone, takes such an answer for a good one with nothing in it.
it('makes the Stellar library say what went wrong when a server breaks off in the middle of an answer', async () => {
  const server = createServer((_, reply) => {
    reply.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' })
    reply.write('{"jsonrpc":"2.0","id":1,"result":{', () => reply.destroy())
  })
  await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
  const { port } = server.address() as AddressInfo
  const own = globalThis.fetch
  globalThis.fetch = ending(own)
  try {
    const rpcServer = new rpc.Server(`http://127.0.0.1:${port}/`, { allowHttp: true })
    await expect(rpcServer.getLatestLedger()).rejects.toThrow(/terminated|other side closed|aborted|network/i)
  } finally {
    globalThis.fetch = own
    await new Promise(closed => server.close(closed))
  }
})
it('passes a whole answer on as it came', async () => {
  const full = async () => Response.json({ much: 7 }, { status: 402, headers: { 'x-price': '1' } })
  const answer = await ending(full as typeof fetch)('https://a.example/', { signal: AbortSignal.timeout(5_000) })
  expect([answer.status, answer.headers.get('x-price'), await answer.json()]).toEqual([402, '1', { much: 7 }])
})
it('never repeats something that may have arrived', async () => {
  for (const failure of [cutOff, lost(), lost({ code: 'ECONNREFUSED', errors: [{ syscall: 'connect' }, { syscall: 'read' }] })]) {
    const { ask, seen } = flaky(failure)
    await expect(patient(ask, quick)('https://shop.example/', post)).rejects.toBe(failure)
    expect(seen).toHaveLength(1)
  }
})
it('repeats reads, and questions to a harmless host, even when cut off', async () => {
  const read = flaky(cutOff)
  await patient(read.ask, quick)('https://a.example/')
  expect(read.seen).toHaveLength(2)
  const rpc = flaky(cutOff, cutOff)
  await patient(rpc.ask, { ...quick, harmless: ['rpc.example'] })(new Request('https://rpc.example/', post))
  expect(rpc.seen).toEqual(['pay', 'pay', 'pay'])
})
it('gives up in the end, and at once when the caller has run out of time', async () => {
  const forever = flaky(...Array<Error>(100).fill(offline))
  await expect(patient(forever.ask, { waitMs: 1, forMs: 30 })('https://a.example/')).rejects.toBe(offline)
  const stopped = flaky(offline)
  await expect(patient(stopped.ask, quick)('https://a.example/', { signal: AbortSignal.abort() })).rejects.toBe(offline)
  expect(stopped.seen).toHaveLength(1)
})
it('gets through to a real server that was not up yet', async () => {
  const server = createServer((_, reply) => reply.end('awake'))
  await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
  const { port } = server.address() as AddressInfo
  await new Promise(closed => server.close(closed))
  const answer = patient(fetch, { waitMs: 50, forMs: 5_000 })(`http://127.0.0.1:${port}/`, post)
  await new Promise(done => setTimeout(done, 200))
  await new Promise<void>(ready => server.listen(port, '127.0.0.1', ready))
  expect(await (await answer).text()).toBe('awake')
  await new Promise(closed => server.close(closed))
})
