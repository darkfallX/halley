import type { KeyObject } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { digest } from '@orbit/domain'
import type { PassedLeg, Played, Round } from '@orbit/sdk'
import { answerFrom, seal } from './answer.ts'
import { type Copy, HUNDRED, UNIT, type Workshop, makeCopy, pocketsOf } from './copy.ts'
import { type Shapes, type Stopped, fly } from './flight.ts'
import { type HandedOver, OPEN_SECONDS, handOver, prepareCards } from './hand-over.ts'
import { markOf, playedIn, sentSince } from './mark.ts'
import { type SignedEarly, askTreasury, payNow, signEarly, tell } from './money.ts'
import { lookAround } from './watchers.ts'

/** What only our server needs to run a round: the prepared cards, and two trades that worked. */
export type Kit = { cards: Record<string, string>; shapes: Shapes; before: Round['before'] }

/** Makes a copy, and proves that it works before anybody can touch it: 100 comes home, contracts are told, and so the treasury trades. */
export async function stock(shop: Workshop, id: string): Promise<{ copy: Copy; kit: Kit }> {
  const { chain, office, master } = shop
  const copy = await makeCopy(shop, id)
  const { carrier } = pocketsOf(master, id)
  const shapes: Shapes = {}
  const lap: PassedLeg[] = []
  const end = await fly({ chain, copy, carrier, amount: HUNDRED, shapes, onPassed: leg => lap.push(leg), another: home => home < 1 })
  if ('finding' in end) throw new Error(`the dollar did not come home in a new copy: ${end.finding.says}`)
  const { ledger } = lap.at(-1)!
  const told = await tell(chain, office, copy, { home: true, ledger, amount: HUNDRED, digest: digest('lap', lap) }, turnOf(id))
  const treasury = await askTreasury(chain, office, copy)
  if (!treasury.traded) throw new Error(`the treasury of a new copy would not trade, with code ${treasury.code}`)
  return { copy, kit: { cards: await prepareCards(chain, copy), shapes, before: { lap, told, treasury } } }
}

export type RoundOptions = {
  shop: Pick<Workshop, 'chain' | 'master' | 'office'>
  copy: Copy
  kit: Kit
  /** The public key of the visitor. The secret one never leaves their browser. */
  visitor: string
  /** Signs the answer. */
  key: KeyObject
  /** Hears everything as it happens. */
  show: (news: Partial<Round>) => void
  /** Our server is about to stop. Then a round in which nothing has been changed yet ends. */
  stopping?: () => boolean
}

/** A card signed in the last second can still land a moment later. */
const GRACE_SECONDS = 15
/** The lap that was on its way at the change proves nothing. These many after it do. */
const LAPS_TO_BE_SURE = 2
/** When nobody does anything for so long, the dollar flies less often. */
const PATIENCE_MS = 120_000
const REST_MS = 20_000
const LEGS_SHOWN = 8
/** Stellar's public record can be some ledgers behind. */
const RECORD_SECONDS = 60

/** All that the flight learns from the outside before it has answered. `homeAtChange` is how many laps were home by then. */
type Shared = { home: number; homeAtChange: number | null; openSince: number | null; landing: boolean }

const now = () => new Date().toISOString()
/** Two of the three reporters are enough, and they take turns. */
const turnOf = (id: string) => Number.parseInt(id.slice(0, 8), 16)

/**
 * One round, from giving the copy away until the answer is marked. Until it has answered, it watches a single thing: how many
 * transactions the visitor's account has sent. That says that something changed, and not what. Throws when we break down.
 */
export async function playRound(o: RoundOptions): Promise<void> {
  const until = Math.floor(Date.now() / 1_000) + OPEN_SECONDS
  const shared: Shared = { home: 0, homeAtChange: null, openSince: null, landing: false }
  const passed: PassedLeg[] = []
  const flight = takeOff(o, until, shared, passed)
  flight.catch(() => {}) // it is waited for below, and may break down before that

  // The payer checks and signs before anybody can change anything.
  const [given, early] = await Promise.all([
    handOverIn(o, until),
    signEarly(o.shop.chain, o.copy, pocketsOf(o.shop.master, o.copy.id).payer, until),
  ]).catch(async error => {
    shared.landing = true
    await flight.catch(() => {})
    throw error
  })
  shared.openSince = Date.now()
  o.show({
    state: 'your turn',
    handOver: { hash: given.hash, ledger: given.ledger },
    cards: given.cards,
    until: new Date(until * 1_000).toISOString(),
  })

  const [end] = await Promise.all([flight, watchNumber(o, given.number, until, shared)])
  if (!('finding' in end)) {
    if (shared.homeAtChange === null) return o.show({ state: 'over', now: null, cards: null, mark: 'not played' })
    if (end.laps <= shared.homeAtChange + LAPS_TO_BE_SURE) throw new Error('something changed just when the dollar had landed for good')
  }
  await answerAndMark(o, { given, early, end, changed: shared.homeAtChange !== null, lastLedger: passed.at(-1)?.ledger ?? given.ledger })
}

const handOverIn = ({ shop, copy, kit, visitor }: RoundOptions, until: number) =>
  handOver(shop.chain, copy, pocketsOf(shop.master, copy.id).boss, kit.cards, visitor, until)
const tooLate = (until: number) => Date.now() / 1_000 > until + GRACE_SECONDS

function takeOff({ shop, copy, kit, show, stopping }: RoundOptions, until: number, shared: Shared, passed: PassedLeg[]) {
  return fly({
    chain: shop.chain,
    copy,
    carrier: pocketsOf(shop.master, copy.id).carrier,
    amount: UNIT,
    shapes: kit.shapes,
    onGoing: (leg, lap) => show({ now: { leg, lap, since: now() } }),
    onPassed: leg => {
      passed.push(leg)
      show({ passed: passed.slice(-LEGS_SHOWN) })
    },
    onRefused: () => show({ now: null, refusedAt: now() }),
    another: async laps => {
      shared.home = laps
      if (shared.homeAtChange !== null) return laps <= shared.homeAtChange + LAPS_TO_BE_SURE
      if (shared.landing || tooLate(until) || stopping?.()) return false
      if (shared.openSince !== null && Date.now() - shared.openSince > PATIENCE_MS) await rest(shared)
      return true
    },
  }).finally(() => (shared.landing = true))
}
async function rest(shared: Shared) {
  for (const end = Date.now() + REST_MS; Date.now() < end && shared.homeAtChange === null; ) await sleep(500)
}

/** Ends when the account's number has moved, or when it no longer can. */
async function watchNumber({ shop, copy, show }: RoundOptions, number: bigint, until: number, shared: Shared) {
  for (let last = false; (await shop.chain.numberOf(copy.boss)) < number; ) {
    if (last || tooLate(until)) return
    last = shared.landing
    if (!last) await sleep(1_000)
  }
  shared.homeAtChange = shared.home
  show({ state: 'looking', changedAt: now(), cards: null })
  const looks = await lookAround(shop.chain, copy).catch(() => null)
  if (looks) show({ looks })
}

type Flown = { given: HandedOver; early: SignedEarly; end: Stopped | { laps: number }; changed: boolean; lastLedger: number }

async function answerAndMark({ shop, copy, key, show }: RoundOptions, { given, early, end, changed, lastLedger }: Flown) {
  const { chain, office } = shop
  const stopped = 'finding' in end ? end : null
  const answer = seal(answerFrom(copy.id, end, now()), key)
  show({ state: 'answered', now: null, cards: null, answer })

  const leg = stopped?.leg ?? 'A'
  const paying = payNow(chain, copy, leg, early).then(
    payment => show({ payment: { leg, ...early.checked[leg], ...payment } }),
    () => {}, // then the page says that there is none
  )
  const ledger = stopped?.trip?.ledger ?? lastLedger
  const lap = { home: !stopped, ledger, amount: UNIT, digest: answer.digest }
  show({ told: await tell(chain, office, copy, lap, turnOf(copy.id)) })

  // The answer stands on Stellar now, and nobody can change it. Only from here on do we read what the visitor sent.
  const played = await whatWasPlayed(copy, given.hash, changed, stopped?.trip?.ledger)
  show({ played, mark: markOf(answer.answer, played) })
  if (stopped) show({ treasury: await askTreasury(chain, office, copy) })
  await paying
  show({ state: 'over' })
}

async function whatWasPlayed(copy: Copy, handOver: string, changed: boolean, before?: number): Promise<Played | null> {
  for (const end = Date.now() + RECORD_SECONDS * 1_000; ; await sleep(1_000)) {
    const played = playedIn(copy, await sentSince(copy, handOver), before)
    if (played || !changed) return played
    if (Date.now() > end) throw new Error("Stellar's public record does not show yet what was changed")
  }
}

/** Ends a round that broke off on our side. If somebody had changed something by then, it counts against us. */
export async function breakOff(round: Round, problem: string): Promise<Round> {
  const { copy, handOver: given, changedAt, answer } = round
  const played = given && (await whatWasPlayed(copy, given.hash, changedAt !== null, answer?.answer.trip?.ledger))
  const mark = markOf(answer?.answer ?? null, played)
  return { ...round, version: round.version + 1, state: 'over', now: null, cards: null, played, mark, problem }
}
