import { generateKeyPairSync, verify } from 'node:crypto'
import { digest } from '@orbit/domain'
import type { Mark, RoundAnswer } from '@orbit/sdk'
import { address, call, i128, u32 } from '@orbit/stellar'
import type { xdr } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import { answerFrom, seal } from '../src/answer.ts'
import { CARDS, NOTHING } from '../src/cards.ts'
import { type Sent, markOf, playedIn, tooSmall } from '../src/mark.ts'
import { copy, envelope } from './pretend.ts'

const sent = (operation: xdr.Operation, more: Partial<Sent> = {}): Sent => ({
  hash: 'a'.repeat(64),
  ledger: 100,
  successful: true,
  created_at: '2026-12-26T00:00:00Z',
  envelope_xdr: envelope(operation),
  ...more,
})
const card = (id: string) => CARDS.find(c => c.id === id)!
const cheat = (bps: number) => call(copy.pools.A, 'set_short_delivery', u32(bps))
const answer = (says: Partial<RoundAnswer>): RoundAnswer => ({
  round: 'pretend',
  verdict: 'stopped',
  place: null,
  fault: null,
  short: null,
  says: '',
  trip: null,
  at: '',
  ...says,
})
const right = (id: string, short: number | null = null) => {
  const { place, fault } = card(id)
  return place ? answer({ place, fault, short: fault === 'pays less' ? (short ?? 1_000) : null }) : answer({ verdict: 'fine' })
}
const mark = (a: RoundAnswer | null, ...all: Sent[]) => markOf(a, playedIn(copy, all))

describe('reading from Stellar what the visitor did', () => {
  it('knows every card, and nothing else', () => {
    for (const { id, act } of CARDS) expect(playedIn(copy, [sent(act(copy))])).toMatchObject({ what: 'card', card: id })
    const others = [
      call(copy.pools.A, 'drain', u32(5_000)),
      call(copy.pools.C, 'deposit', i128(1n), i128(1n)),
      call(copy.coins.usd, 'mint', address(copy.carrier), i128(1n)),
    ]
    for (const operation of others) expect(playedIn(copy, [sent(operation)])).toMatchObject({ what: 'something else', card: null })
    const two = sent(cheat(1_000), { envelope_xdr: envelope(cheat(1_000), cheat(1_000)) })
    expect(playedIn(copy, [two])).toMatchObject({ what: 'something else' })
    expect(playedIn(copy, [])).toBeNull()
  })

  it('finds the size of a cheat that the visitor chose', () => {
    for (const bps of [30, 742, 5_000]) expect(playedIn(copy, [sent(cheat(bps))])).toMatchObject({ card: 'pool-a-pays-less', short: bps })
    expect(playedIn(copy, [sent(cheat(0))])).toMatchObject({ card: NOTHING, short: null })
    expect([30, 50, 51].map(bps => tooSmall(playedIn(copy, [sent(cheat(bps))])))).toEqual([true, true, false])
  })
})

describe('holding the answer against it', () => {
  it('is right about each card only with the right place and the right reason', () => {
    for (const { id, act } of CARDS)
      for (const other of CARDS) {
        const expected: Mark = id === other.id ? (id === NOTHING ? 'left alone' : 'found') : 'wrong'
        const said = mark(right(other.id), sent(act(copy)))
        if (id === other.id) expect(said).toBe(expected)
        else if (id === NOTHING) expect(said).toBe('false alarm')
        else expect(said).toBe(other.id === NOTHING ? 'missed' : 'wrong')
      }
  })

  it('has to know how large a cheat was, to the hundredth of a percent', () => {
    expect(mark(right('pool-a-pays-less', 742), sent(cheat(742)))).toBe('found')
    expect(mark(right('pool-a-pays-less', 743), sent(cheat(742)))).toBe('found')
    expect(mark(right('pool-a-pays-less', 744), sent(cheat(742)))).toBe('wrong')
    expect(mark(answer({ place: 'Pool A', fault: 'pays less', short: null }), sent(cheat(742)))).toBe('wrong')
    expect(mark(answer({ verdict: 'fine' }), sent(cheat(30)))).toBe('missed')
  })

  it('counts no answer, and "we cannot tell", against us', () => {
    const played = sent(cheat(1_000))
    expect(mark(null, played)).toBe('no answer')
    expect(mark(answer({ verdict: 'unsure' }), played)).toBe('unsure')
    expect(mark(answer({ verdict: 'unsure' }), sent(card(NOTHING).act(copy)))).toBe('unsure')
  })

  it('calls it a false alarm when it accuses somebody before anything was played', () => {
    expect(mark(right('pool-a-empty'))).toBe('false alarm')
    expect(mark(answer({ verdict: 'fine' }))).toBe('not played')
    expect(mark(null)).toBe('not played')
  })

  it('sets a round aside only when Stellar shows that something other than one card was played', () => {
    const [first, second] = [sent(cheat(1_000)), sent(card('pool-c-empty').act(copy), { hash: 'b'.repeat(64), ledger: 101 })]
    expect(mark(right('pool-a-pays-less'), first, second)).toBe('set aside')
    // What came after the answer cannot have disturbed it.
    expect(markOf(right('pool-a-pays-less'), playedIn(copy, [first, second], 100))).toBe('found')
    expect(mark(right('pool-a-pays-less'), sent(call(copy.pools.A, 'drain', u32(5_000))))).toBe('set aside')
    expect(mark(null, sent(cheat(1_000), { successful: false }))).toBe('not taken')
  })

  it('does not take credit for a trip that was refused before anything was changed', () => {
    const early = { ...right('pool-a-frozen'), trip: { hash: 'b'.repeat(64), ledger: 99, code: 11 } }
    expect(mark(early, sent(card('pool-a-frozen').act(copy)))).toBe('false alarm')
    expect(mark({ ...early, trip: { ...early.trip, ledger: 100 } }, sent(card('pool-a-frozen').act(copy)))).toBe('found')
  })
})

it('signs its answer so that nobody can change it afterwards, not even us', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const said = answerFrom('pretend', { laps: 3 }, '2026-12-26T00:00:00.000Z')
  const sealed = seal(said, privateKey)
  expect(sealed.digest).toBe(digest('answer', said))
  const holds = (a: RoundAnswer) => verify(null, Buffer.from(digest('answer', a)), publicKey, Buffer.from(sealed.signature, 'base64'))
  expect([holds(said), holds({ ...said, verdict: 'stopped' }), holds({ ...said, at: 'later' })]).toEqual([true, false, false])
})
