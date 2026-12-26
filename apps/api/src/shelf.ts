import { type KeyObject, randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import type { Keypair } from '@stellar/stellar-sdk'
import {
  CARDS,
  CHEAT,
  type Copy,
  type Kit,
  type Office,
  RIGHT,
  TOO_SMALL,
  WATCHERS,
  type Workshop,
  bankOf,
  breakOff,
  openOffice,
  playRound,
  stock,
} from '@orbit/blind'
import type { Store } from '@orbit/db'
import { XLM } from '@orbit/journeys'
import type { Round, RoundInShort, Rounds, RoundsScore } from '@orbit/sdk'
import type { Chain } from '@orbit/stellar'
import { ourFault } from './engine.ts'

export type ShelfOptions = {
  store: Store
  /** A connection of its own, so that rounds never slow the laps down. */
  chain: Chain
  /** The fingerprints of the contract code. A copy runs the same code as the public orbit. */
  code: Record<string, string>
  /** The keys of every copy are worked out from this one. */
  master: Keypair
  /** Signs the answers. */
  key: KeyObject
  /** How many copies wait for somebody. */
  target: number
}

/** A page that waits for news gets an answer after so long, with or without any. */
const WAIT_MS = 10_000
/** One copy costs about 40 test XLM. An account from the faucet starts with 10,000. */
const NEARLY_EMPTY = 200n * 10_000_000n
const AFTER_TROUBLE_MS = 30_000
const A_COPY_TAKES_SECONDS = 70

/** Keeps private copies of the route ready, and runs a round for everyone who takes one. */
export class Shelf {
  readonly #o: ShelfOptions
  readonly #live = new Map<string, Round>()
  readonly #news = new EventEmitter().setMaxListeners(0)
  readonly #playing = new Set<Promise<void>>()
  #making: Promise<void> | null = null
  #began = 0
  #shop: Workshop | null = null
  #bank = 0
  #quietUntil = 0
  #timers: NodeJS.Timeout[] = []
  #stopping = false

  constructor(o: ShelfOptions) {
    this.#o = o
  }

  start() {
    this.#timers = [setInterval(this.#fill, 5_000), setInterval(this.#closeLeftovers, 300_000)]
    this.#closeLeftovers()
    this.#fill()
  }

  /** A round in which something was changed is played to the end. In all others nothing is lost, so they end now. */
  async stop() {
    this.#stopping = true
    this.#timers.forEach(clearInterval)
    await Promise.allSettled(this.#playing)
  }

  get open() {
    return this.#live.size
  }

  /** Gives a copy to whoever holds the secret key that goes with `visitor`. Null when there is none left. */
  async take(visitor: string, ours: boolean): Promise<string | null> {
    if (this.#stopping) return null
    const taken = await this.#o.store.rounds.take<Copy, Kit>(ours)
    if (!taken) return null
    const { id, copy, kit } = taken
    this.#live.set(id, opening(copy, kit!.before, ours))
    const playing = this.#play(id, copy, kit!, visitor).finally(() => this.#playing.delete(playing))
    this.#playing.add(playing)
    this.#fill()
    return id
  }

  /** The round as it is now. With `after`, waits a while for something newer. */
  async round(id: string, after = 0): Promise<Round | null> {
    const live = this.#live.get(id)
    if (live && live.version <= after) await once(this.#news, id, { signal: AbortSignal.timeout(WAIT_MS) }).catch(() => {})
    return this.#live.get(id) ?? this.#o.store.rounds.get<Round>(id)
  }

  async summary(): Promise<Rounds> {
    const { rounds } = this.#o.store
    const [ready, visitors, ours, latest] = await Promise.all([
      rounds.ready(),
      rounds.score(false, RIGHT),
      rounds.score(true, RIGHT),
      rounds.latest<Round>(20),
    ])
    const waited = this.#making ? (Date.now() - this.#began) / 1_000 : 0
    return {
      ready,
      open: this.open,
      readyInSeconds: ready ? null : Math.max(5, Math.round(A_COPY_TAKES_SECONDS - waited)),
      cards: CARDS.map(({ id, place, fault }) => ({ id, place, fault })),
      watchers: [...WATCHERS],
      cheat: { ...CHEAT, tooSmall: TOO_SMALL },
      visitors: visitors as RoundsScore,
      ours: ours as RoundsScore,
      latest: latest.map(({ round, seconds }) => inShort(round, seconds)),
    }
  }

  async #play(id: string, copy: Copy, kit: Kit, visitor: string) {
    const { chain, master, key } = this.#o
    try {
      const { office } = await this.#workshop()
      const shop = { chain, master, office }
      const show = (news: Partial<Round>) => this.#show(id, news)
      await playRound({ shop, copy, kit, visitor, key, show, stopping: () => this.#stopping })
      await this.#close(this.#live.get(id)!)
    } catch (error) {
      complain(`round ${id}`)(error)
      await this.#giveUp(this.#live.get(id)!, ourFault(error))
    } finally {
      this.#live.delete(id)
      this.#news.emit(id)
    }
  }

  #show(id: string, news: Partial<Round>) {
    const round = { ...this.#live.get(id)!, ...news }
    round.version++
    this.#live.set(id, round)
    this.#news.emit(id)
    // Written down whenever a restart would otherwise lose something. The end is written by `#close`.
    if (news.state && news.state !== 'over') this.#o.store.rounds.save(id, round).catch(complain(`round ${id}`))
  }

  async #close(round: Round) {
    const { mark, played, answer } = round
    // Stellar counts in whole seconds, so a very quick answer can seem to come before the question.
    const seconds = played && answer ? Math.max(0, (Date.parse(answer.answer.at) - Date.parse(played.at)) / 1_000) : null
    await this.#o.store.rounds.close(round.id, round, { mark: mark!, seconds })
  }

  /** When even that does not work, the round stays open, and is closed later. */
  async #giveUp(round: Round, problem: string) {
    await breakOff(round, problem)
      .then(ended => this.#close(ended))
      .catch(complain(`round ${round.id}`))
  }

  /** Rounds that a stopped server left open. */
  #closeLeftovers = () =>
    void this.#o.store.rounds
      .open<Copy, Kit, Round>()
      .then(async left => {
        for (const { id, copy, kit, round, ours } of left)
          if (!this.#live.has(id))
            await this.#giveUp(round ?? opening(copy, kit!.before, ours), 'our server was restarted during this round')
      })
      .catch(complain('rounds'))

  /** Whoever is playing comes first, so new copies wait, unless there is none left. */
  #fill = () => {
    if (this.#stopping || this.#making || Date.now() < this.#quietUntil) return
    this.#making = this.#make()
      .catch(error => {
        this.#quietUntil = Date.now() + AFTER_TROUBLE_MS
        complain('new copy')(error)
      })
      .finally(() => (this.#making = null))
  }
  async #make() {
    const { rounds } = this.#o.store
    await rounds.throwAway()
    const ready = await rounds.ready()
    if (ready >= this.#o.target || (ready && this.open) || isTight()) return
    this.#began = Date.now()
    const shop = await this.#workshop()
    const one = async () => {
      const id = randomUUID()
      const { copy, kit } = await stock(shop, id)
      await rounds.add(id, copy, kit)
    }
    await Promise.all(ready || this.#o.target < 2 ? [one()] : [one(), one()])
  }

  /** What all copies share. When the account that pays for them is nearly empty, the next one takes over. */
  async #workshop(): Promise<Workshop> {
    const { chain, code, master } = this.#o
    for (;;) {
      const bank = bankOf(master, this.#bank)
      if (this.#shop?.bank.publicKey() !== bank.publicKey()) {
        await chain.fund(bank.publicKey())
        const office: Office = this.#shop?.office ?? (await openOffice(chain, master, code, bank))
        this.#shop = { chain, code, master, bank, office }
      }
      if ((await chain.balance(XLM.contract, bank.publicKey())) > NEARLY_EMPTY) return this.#shop
      this.#bank++
    }
  }
}

const opening = (copy: Copy, before: Round['before'], ours: boolean): Round => ({
  id: copy.id,
  version: 1,
  state: 'opening',
  ours,
  takenAt: new Date().toISOString(),
  until: null,
  copy,
  before,
  handOver: null,
  cards: null,
  now: null,
  passed: [],
  changedAt: null,
  refusedAt: null,
  looks: null,
  answer: null,
  told: null,
  payment: null,
  treasury: null,
  played: null,
  mark: null,
  problem: null,
})

const inShort = ({ id, ours, takenAt, mark, answer, played }: Round, seconds: number | null): RoundInShort => ({
  id,
  ours,
  takenAt,
  mark,
  says: answer?.answer.says ?? null,
  played: played && { card: played.card, short: played.short },
  seconds,
})

/** A small host stops a program that takes too much memory. Then new copies have to wait. */
function isTight() {
  const most = process.constrainedMemory()
  return most > 0 && most < 2 ** 40 && process.memoryUsage.rss() > 0.85 * most
}

const complain = (what: string) => (error: unknown) => console.error(`${what}:`, error instanceof Error ? error.message : error)
