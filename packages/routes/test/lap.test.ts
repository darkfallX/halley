import { readFile } from 'node:fs/promises'
import { Keypair } from '@stellar/stellar-sdk'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type Store, openStore } from '@orbit/db'
import { type Chain, NoAnswer, Refused, address } from '@orbit/stellar'
import { R01_STEPS, beginRecovery, lapAccount, runLap } from '../src/lap.ts'
import type { Manifest } from '../src/manifest.ts'
import { unlessTooLate } from '../src/reasons.ts'
import type { FeedKeeper } from '../src/upkeep.ts'

let store: Store
let manifest: Manifest
beforeAll(async () => {
  store = await openStore()
  manifest = JSON.parse(await readFile('config/testnet/manifest.json', 'utf8'))
}, 60_000)
afterAll(() => store.close())

/**
 * A network that does what the contracts do: 0.7% lost on the way out, 0.3% on the way home, and no to anything huge.
 * `noes` are the reasons our guard gives for that last no, one for each time it is asked.
 */
function pretend(owner: string, thief = 0n, noes = [14]) {
  const held = { ODUSD: 1_000_0000000n, ODEUR: 0n }
  const name = (token: string) => (token === manifest.assets.ODUSD ? 'ODUSD' : 'ODEUR') as keyof typeof held
  let sent = 0
  const chain = {
    ledger: async () => 100,
    balance: async (token: string) => held[name(token)],
    read: async (contract: string, method: string) => {
      if (method === 'active_policy') return [1, null]
      if (method === 'next_nonce') return 1n
      if (method === 'preview' && sent === 2) throw new Refused('x', noes.length > 1 ? noes.shift() : noes[0], manifest.guard)
      if (method === 'preview') return { floor_out: 1n }
      return contract === manifest.pools.A ? 9_930_000n : 9_900_000n
    },
    readTogether: async () => Promise.reject(new NoAnswer('nobody answers')),
    simulate: async () => ({}),
    sign: () => ({ hash: `${owner}-${sent}`, validUntil: 1, bytes: '' }),
    submit: async ({ hash }: { hash: string }) => {
      const settled = { status: 'success', hash, ledger: 101, feePaid: 100n }
      const [debit, credit] =
        [
          [10_000_000n, 9_930_000n],
          [9_930_000n, 9_900_000n],
        ][sent] ?? []
      if (sent === 0) [held.ODUSD, held.ODEUR] = [held.ODUSD - debit!, credit!]
      if (sent === 1) [held.ODUSD, held.ODEUR] = [held.ODUSD + credit! - thief, 0n]
      return sent++ === 2 ? { ...settled, value: ['Refused', noes[0]], words: 'what it said' } : { ...settled, value: { debit, credit } }
    },
  }
  return chain as unknown as Chain
}
const account = Keypair.random()
async function fly(
  id: string,
  chain: Chain,
  feeds = { fresh: async () => {} } as unknown as FeedKeeper,
  more: { label?: string; account?: Keypair } = {},
) {
  await store.createRun(id, { network: 'testnet', actor: 'someone', idempotencyKey: id, route: 'R01', params: {}, steps: R01_STEPS })
  await store.claimRun(['R01'])
  return runLap({ chain, store, manifest, feeds, account, id, atoms: 10_000_000n, ...more })
}
const lap = (id: string, thief = 0n) => fly(id, pretend(id, thief))

it('goes out, comes home, and is refused the trade that is too large', async () => {
  expect(await lap('one')).toMatchObject({
    state: 'COMPLETED',
    refusal: { code: 14, words: 'what it said' },
    accounting: { returned: '9900000', principalDelta: '-100000', networkFees: '300' },
  })
})

it('names the pool only when the pool or the guard said no, also when that was after sending', async () => {
  const undone = async (id: string, code: number) => {
    const chain = Object.assign(pretend(id), {
      submit: async ({ hash }: { hash: string }) => ({ status: 'failed', hash, ledger: 101, feePaid: 100n }),
      whyUndone: async () => new Refused('x', code, manifest.guard),
    })
    return (await fly(id, chain)).stoppedAt
  }
  expect(await undone('too slow', 12)).toMatchObject({ fault: 'ours', reason: expect.stringContaining('too old'), venueName: 'Pool A' })
  expect(await undone('too thin', 14)).toMatchObject({ fault: 'route', reason: 'it would lose too much', venueName: 'Pool A' })
})

/** A lap whose first questions to our guard get this "no". Counts how often it asked, set new prices at once, and sent something. */
async function turnedDown(id: string, times: number, code: number) {
  const [chain, seen] = [pretend(id), { asked: 0, renewed: 0, sent: 0 }]
  const { submit } = chain
  Object.assign(chain, {
    simulate: async () => {
      if (++seen.asked <= times) throw new Refused('x', code, manifest.guard)
      return {}
    },
    submit: (signed: Parameters<Chain['submit']>[0]) => (seen.sent++, submit(signed)),
  })
  const report = await fly(id, chain, { fresh: async (anyway = false) => void (seen.renewed += Number(anyway)) } as FeedKeeper)
  return { ...report, seen }
}

it('asks again with new prices when ours had become too old, as long as nothing was sent', async () => {
  expect(await turnedDown('old prices', 2, 12)).toMatchObject({ state: 'COMPLETED', seen: { asked: 5, renewed: 2, sent: 3 } })
  expect(await turnedDown('always old', 1e9, 12)).toMatchObject({
    state: 'FAILED',
    stoppedAt: { fault: 'ours', reason: expect.stringContaining('too old') },
    seen: { asked: 3, renewed: 2, sent: 0 },
  })
  // A real "no" is taken the first time.
  expect(await turnedDown('a real no', 1, 14)).toMatchObject({
    state: 'FAILED',
    stoppedAt: { fault: 'route' },
    seen: { asked: 1, sent: 0 },
  })
})

it('counts the last trade as refused only when size was the reason', async () => {
  const last = async (...noes: number[]) => {
    const { state, refusal, stoppedAt } = await fly(`no ${noes}`, pretend(`no ${noes}`, 0n, noes))
    return [state, refusal?.code ?? stoppedAt?.fault, stoppedAt?.reason]
  }
  expect(await last(14)).toEqual(['COMPLETED', 14, undefined])
  expect(await last(5)).toEqual(['PARTIAL', 'route', 'this route is paused'])
  // Old prices: it is asked again before anything is written down. If they got too old after that, the trade proves nothing.
  expect(await last(12, 14)).toEqual(['COMPLETED', 14, undefined])
  for (const noes of [[12], [14, 12]]) expect(await last(...noes)).toEqual(['PARTIAL', 'ours', expect.stringContaining('too old')])
})

it("lets our guard's no pass as an answer, but no other error", async () => {
  const said = (error: Error) => unlessTooLate('GUARD', Promise.reject(error))
  expect(await said(new Refused('x', 14, 'GUARD'))).toBeUndefined()
  for (const error of [new Refused('x', 12, 'GUARD'), new Refused('x', 14, 'COIN'), new Error('connection lost')])
    await expect(said(error)).rejects.toBe(error)
})

it('lets the next lap use the same account at once', async () => {
  expect((await lap('two')).stoppedAt).toBeNull()
  expect((await lap('three')).stoppedAt).toBeNull()
})

it('takes new laps while it still waits to hear about an old payment, and closes only what was left behind', async () => {
  const begin = async (id: string) => {
    await store.createRun(id, { network: 'testnet', actor: 'someone', idempotencyKey: id, route: 'R01', params: {}, steps: R01_STEPS })
    await store.claimRun(['R01'])
  }
  const state = async (id: string) => (await store.run(id))?.state
  await begin('paying')
  for (const to of ['PLANNED', 'READY', 'RUNNING'] as const) await store.moveRun('paying', to)
  for (const to of ['OBSERVED', 'QUOTED', 'SIMULATED', 'POLICY_CHECKED', 'RESERVED', 'AUTHORIZED'] as const)
    await store.moveStep('paying', 0, to)
  const generation = (await store.lease('an old account', 'paying', 120))!
  await store.recordAttempt('paying', 0, {
    network: 'testnet',
    hash: 'sent just before the end',
    source: 'an old account',
    generation,
    validUntil: 0,
  })
  await begin('early')

  // The provider is silent at first, and then remembers.
  let answer = (_: object) => {}
  const heard = new Promise<object>(done => (answer = done))
  const { finished } = await beginRecovery(store, { settle: () => heard } as unknown as Chain, () => true)
  expect((await lap('new')).state).toBe('COMPLETED')
  expect([await state('early'), await state('paying')]).toEqual(['BLOCKED', 'RUNNING'])

  answer({ status: 'success', hash: 'sent just before the end', ledger: 7 })
  expect(await finished).toEqual([{ run: 'paying', step: 0, hash: 'sent just before the end', outcome: 'success' }])
  expect([await state('paying'), await state('new')]).toEqual(['RECOVERY_REQUIRED', 'COMPLETED'])
})

it('holds every lap when one single unit is missing, until a person has looked', async () => {
  expect(await store.held('R01')).toBeNull()
  // The receipt says that all of it arrived, and the balance says that one unit did not.
  const report = await lap('robbed', 1n)
  expect(report).toMatchObject({ state: 'PARTIAL', stoppedAt: { fault: 'ours', venueName: 'Pool C' } })
  expect(await store.held('R01')).toMatchObject({ run: 'robbed', why: 'the balances after "home" do not match its receipt' })
  expect([await store.resume('R01'), await store.held('R01')]).toEqual([true, null])
})

it('never says that the dollar came home when one unit is missing only at the very end', async () => {
  const [chain, last] = [pretend('late thief'), { looks: 0 }]
  const { balance } = chain
  // One look before it leaves, one after each of the three trades, and one at the end. Only the last finds a unit less.
  chain.balance = async (token, owner) => (await balance(token, owner)) - (token === manifest.assets.ODUSD && ++last.looks === 5 ? 1n : 0n)
  const why = 'the balances at the end do not match the last receipt'
  expect(await fly('late thief', chain)).toMatchObject({
    state: 'PARTIAL',
    refusal: { code: 14 },
    stoppedAt: { fault: 'ours', reason: why },
  })
  expect(await store.held('R01')).toMatchObject({ run: 'late thief', why })
  await store.resume('R01')
})

/** A lap that is turned down from its `nth` question on. `others` is what the network answers to anyone who looks into it. */
async function stopped(id: string, nth: number, no: Refused, others: Partial<Record<string, unknown>> = {}) {
  const [chain, asked] = [pretend(id), [] as string[]]
  const { read } = chain
  let questions = 0
  const answer = async (...[contract, method, ...args]: Parameters<Chain['read']>) => {
    if (!['reserves', 'latest', 'authorized'].includes(method)) return read(contract, method, ...args)
    asked.push(method)
    const said = others[method]
    if (said === undefined) throw new NoAnswer('nobody answers')
    return typeof said === 'function' ? said(...args) : said
  }
  Object.assign(chain, {
    read: answer,
    readTogether: (...all: Parameters<Chain['read']>[]) => Promise.all(all.map(q => answer(...q))),
    simulate: async () => (++questions >= nth ? Promise.reject(no) : {}),
  })
  const report = await fly(id, chain)
  const story = (await store.events(id)).filter(e => e.body.stoppedAt).map(e => e.body.stoppedAt)
  return { ...report, asked, story }
}

it('names the place that broke the trip, from what that trip left behind', async () => {
  const { guard, pools, assets } = manifest
  const cheated = {
    moves: [{ coin: assets.ODUSD, from: pools.C, to: account.publicKey(), amount: 8_910_000n }],
    answers: [{ by: pools.C, method: 'swap', value: 9_900_000n }],
  }
  const { state, stoppedAt, story, asked } = await stopped('cheated', 2, new Refused('x', 16, guard, cheated))
  expect([state, asked]).toEqual(['PARTIAL', []])
  // The old fields say what they always said, so old readers go on working.
  expect(stoppedAt).toEqual({
    step: 'home',
    venue: pools.C,
    venueName: 'Pool C',
    fault: 'route',
    code: 16,
    reason: 'less arrived than was promised',
    found: { place: 'Pool C', fault: 'pays less', short: 1_000, says: expect.stringContaining('Pool C pays 10.00% less than it says') },
  })
  expect(story).toEqual([stoppedAt, stoppedAt])
})

it("does not take a pool that a coin's issuer froze for a fault of ours", async () => {
  const { pools, assets } = manifest
  const frozen = JSON.stringify(address(pools.A))
  const no = new Refused('the contract refused with code 11', 11, assets.ODEUR)
  const { stoppedAt } = await stopped('frozen', 1, no, { authorized: (who: unknown) => JSON.stringify(who) !== frozen })
  expect(stoppedAt).toMatchObject({ venueName: 'Pool A', fault: 'route', code: 11, found: { place: 'Pool A', fault: 'frozen' } })
  // Too little of a coin is another number, and that is our own doing.
  expect((await stopped('too little', 1, new Refused('x', 10, assets.ODUSD))).stoppedAt).toMatchObject({
    fault: 'ours',
    found: { place: null },
  })
})

it('ends a lap just the same when it cannot look into it, and does not look when we were only late', async () => {
  const { guard } = manifest
  const blind = await stopped('no view', 1, new Refused('x', 14, guard))
  expect(blind).toMatchObject({ state: 'FAILED', stoppedAt: { fault: 'route', reason: 'it would lose too much' } })
  expect(blind.stoppedAt!.found).toEqual({ place: null, fault: null, says: expect.stringMatching(/^We cannot tell what it is/) })
  const late = await stopped('only late', 1, new Refused('x', 12, guard))
  expect([late.stoppedAt!.fault, late.stoppedAt!.found, late.asked]).toEqual(['ours', undefined, []])
})

it('writes down whose account it is before any money moves, and never the key', async () => {
  const [ours, theirs] = [Keypair.random(), Keypair.random()]
  const account = (master: Keypair, label: string) => lapAccount(master, label).publicKey()
  expect(account(ours, 'a')).toBe(account(ours, 'a'))
  expect(new Set([account(ours, 'a'), account(ours, 'b'), account(theirs, 'a')]).size).toBe(3)

  await fly('labelled', pretend('labelled'), undefined, { label: 'a label', account: lapAccount(ours, 'a label') })
  const story = await store.events('labelled')
  const [saved, sent] = [story.findIndex(e => e.body.label === 'a label'), story.findIndex(e => e.body.to === 'SUBMITTED')]
  expect(story[saved]!.body).toMatchObject({ to: 'PLANNED', ledger: 100, account: account(ours, 'a label') })
  expect([saved >= 0, saved < sent]).toEqual([true, true])
  for (const secret of [ours.secret(), lapAccount(ours, 'a label').secret()]) expect(JSON.stringify(story)).not.toContain(secret)
})
