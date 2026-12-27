import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { CARDS } from '../src/cards.ts'

// The standalone exam only imports Node modules. These tests keep it in step with the rest.
const exam = await readFile('exam.mjs', 'utf8')
const SAVED = 'evidence/exam/every-break.json'
const run = (...args: string[]) => spawnSync(process.execPath, ['exam.mjs', ...args], { encoding: 'utf8' })

it('uses nothing but Node itself', () => {
  const used = [...exam.matchAll(/from '([^']+)'/g)].map(m => m[1]!)
  expect(used.length).toBeGreaterThan(0)
  expect(used.filter(name => !name.startsWith('node:'))).toEqual([])
  expect(exam).not.toMatch(/\bimport\(/)
})
it('knows every break, and marks it the way our server does', () => {
  const table = [...exam.matchAll(/^ {2}'?([a-z0-9-]+)'?: \[(null|'[^']*'), (null|'[^']*'), c => /gm)].map(([, id, place, fault]) => ({
    id: id!,
    place: JSON.parse(place!.replaceAll("'", '"')),
    fault: JSON.parse(fault!.replaceAll("'", '"')),
  }))
  const sorted = <T extends { id: string }>(list: T[]) => list.sort((a, b) => (a.id < b.id ? -1 : 1))
  expect(sorted(table)).toEqual(sorted(CARDS.map(({ id, place, fault }) => ({ id, place, fault }))))
})
it('asks for the same code that we put on Stellar', async () => {
  const { code } = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8')) as { code: Record<string, string> }
  for (const [name, contract] of [
    ['pool', 'lab-pool'],
    ['price', 'lab-feed'],
    ['guard', 'orbit-guard'],
  ])
    expect(exam).toContain(`${name}: '${code[contract!]}'`)
})
it('counts the laps of the public copy, and of no other', async () => {
  const { registry, reporters } = JSON.parse(await readFile('config/testnet/public.json', 'utf8')) as {
    registry: string
    reporters: string[]
  }
  for (const address of [registry, ...reporters]) expect(exam).toContain(`'${address}'`)
})
it('finds every saved answer unchanged, and one word that somebody changed', async () => {
  const good = run('--offline', SAVED)
  expect(good.stdout).toContain('13 right, 0 wrong')
  expect(good.status).toBe(0)

  const folder = await mkdtemp(join(tmpdir(), 'halley-exam-'))
  const saved = JSON.parse(await readFile(SAVED, 'utf8')) as { rounds: { answer: { answer: { place: string | null } } }[] }
  saved.rounds[3]!.answer.answer.place = 'Pool B'
  await writeFile(join(folder, 'changed.json'), JSON.stringify(saved))
  const bad = run('--offline', join(folder, 'changed.json'))
  expect(bad.stdout).toContain('12 right, 1 wrong')
  expect(bad.status).toBe(1)
  await rm(folder, { recursive: true })
})
it('counts a round that did not end, and refuses a list it does not understand', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'halley-exam-'))
  const { rounds } = JSON.parse(await readFile(SAVED, 'utf8')) as { rounds: unknown[] }
  await writeFile(join(folder, 'broken-off.json'), JSON.stringify({ rounds: [rounds[0], { id: null, unfinished: 'no answer' }] }))
  const cut = run('--offline', join(folder, 'broken-off.json'))
  expect(cut.stdout).toContain('1 right, 0 wrong, 1 not finished')
  expect(cut.status).toBe(2)

  // The first has no size, the second cannot have one, the third does not exist, and the last is more than anybody may choose.
  for (const line of ['pool-c-pays-less', 'price-1-lies 10', 'pool-b-empty', 'pool-a-pays-less 80']) {
    await writeFile(join(folder, 'list.txt'), `nothing\n${line}\n`)
    const bad = run('--list', join(folder, 'list.txt'), '--server', 'http://127.0.0.1:1')
    expect(bad.stderr).toContain(`do not understand: ${line}`)
    expect(bad.status).toBe(2)
  }
  await rm(folder, { recursive: true })
})

it('asks again when the line drops, but never takes a second copy', async () => {
  const asked = { copies: 0, looks: 0 }
  let drop = 'the answer'
  const server = createServer((request, reply) => {
    if (request.method === 'POST') {
      asked.copies++
      return drop === 'the copy' ? request.socket.destroy() : reply.end('{"id":"r"}')
    }
    asked.looks++
    if (asked.looks === 1) return request.socket.destroy()
    if (asked.looks === 2) return reply.end('{"version":1,"sta')
    reply.end('{"version":1,"state":"over"}')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const play = async () => {
    const exam = spawn(process.execPath, ['exam.mjs', '--server', `http://127.0.0.1:${(server.address() as AddressInfo).port}`])
    return (await once(exam, 'exit'))[0]
  }
  expect(await play()).toBe(1) // it heard the whole answer: a round in which Halley said nothing
  expect(asked).toEqual({ copies: 1, looks: 3 })
  drop = 'the copy'
  expect(await play()).toBe(2)
  expect(asked).toEqual({ copies: 2, looks: 3 })
  server.close()
}, 30_000)

it('pauses a saved list on an outage and resumes at the next case without losing the first result', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'halley-paused-'))
  const list = join(folder, 'list.txt')
  const saved = join(folder, 'saved.json')
  const stub = join(folder, 'offline.mjs')
  const play = async () => {
    const child = spawn(process.execPath, ['--import', pathToFileURL(stub).href, 'exam.mjs', '--list', list, '--save', saved])
    return (await once(child, 'exit'))[0]
  }
  const rounds = async () => JSON.parse(await readFile(saved, 'utf8')).rounds
  try {
    await writeFile(list, 'nothing\npool-c-frozen\n')
    await writeFile(stub, `globalThis.fetch = async () => { throw new Error('offline', {cause: {code:'ENOTFOUND'}}) }`)
    expect(await play()).toBe(2)
    const first = await rounds()
    expect(first).toEqual([{ id: null, unfinished: expect.stringContaining('ENOTFOUND') }])
    await writeFile(stub, `globalThis.fetch = async () => Response.json({id:'second', version:1, state:'over'})`)
    expect(await play()).toBe(1)
    expect(await rounds()).toEqual([first[0], { id: 'second', unfinished: 'Halley gave no answer' }])
  } finally {
    await rm(folder, { recursive: true })
  }
}, 45_000)

// Extracts of the three Horizon transactions and the two payment operations. Nothing leaves this test.
it('rejects a different minimum for the recorded payment or a reversal of the ledger order', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'halley-proof-'))
  const sample = 'evidence/exam/pool-c.json'
  const stub = join(folder, 'horizon.mjs')
  const fixture = JSON.parse(await readFile('packages/blind/test/pool-c-horizon.json', 'utf8'))
  const {
    rounds: [r],
  } = JSON.parse(await readFile(sample, 'utf8'))
  const check = async () => {
    await writeFile(
      stub,
      `const replies = ${JSON.stringify(fixture)}
      globalThis.fetch = async url => Response.json(replies[url.split('/transactions/')[1]])`,
    )
    return spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, 'exam.mjs', '--recheck', sample], { encoding: 'utf8' })
  }
  try {
    expect((await check()).status).toBe(0)
    const payment = fixture[r.payment.direct.hash + '/operations?include_failed=true']._embedded.records[0]
    const min = payment.parameters[5]
    payment.parameters[5] = payment.parameters[4]
    expect((await check()).status).toBe(1)
    payment.parameters[5] = min
    const answer = fixture[r.told.hash]
    const stamp = answer.paging_token
    answer.paging_token = String(BigInt(payment.id) + 4095n)
    expect((await check()).status).toBe(1)
    answer.paging_token = stamp
    const trip = fixture[r.answer.answer.trip.hash]
    trip.ledger = fixture[r.played.hash].ledger
    trip.paging_token = String(BigInt(fixture[r.played.hash].paging_token) - 4096n)
    expect((await check()).status).toBe(1)
  } finally {
    await rm(folder, { recursive: true })
  }
})
