import type { Campaign, Grant, Network, Trust } from './campaign.ts'
import { type Books, type Lap, isOpen } from './books.ts'
import { Denied, type Evidence, type Holdings, deny } from './gate.ts'
import { type Plan, planDigest, write } from './payment.ts'
import type { Signer } from './signer.ts'

export type Found = { ok: boolean; ledger: number; feePaid: string; returned: string | null }
/** The way to a network. This package has none of its own: whoever calls it brings one. */
export type Rail = {
  network: Network
  holdings(account: string): Promise<Holdings>
  /** Safe to repeat with the same bytes. An error proves nothing. */
  send(bytes: string): Promise<void>
  /**
   * `found` is null when this provider does not know the payment, which is not the same as "it failed". The two times come
   * from the same answer, in Unix seconds: the oldest and the newest ledger that it looked through.
   */
  find(hash: string): Promise<{ found: Found | null; oldest: number; newest: number }>
}
export type Flight = {
  rail: Rail
  signer: Signer
  books: Books
  campaign: Campaign
  trust: Trust
  grants: Grant[]
  manifest: string
  evidence: Evidence
  plan: Plan
  clock?: () => number
  wait?: (ms: number) => Promise<unknown>
}

const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

/** One lap, from the last check to the last coin. Every step is in the books before it happens. */
export async function fly(f: Flight): Promise<Lap> {
  const { rail, signer, books, campaign, trust, grants, manifest, evidence, plan, clock = Date.now } = f
  if (rail.network !== plan.network || signer.network !== plan.network)
    throw new Denied([{ rule: 'network', why: 'the plan, the signer and the connection are not for the same network' }])
  const before = await rail.holdings(plan.account)
  const id = planDigest(plan)
  // Checking the limits and setting the money aside is one step, so two programs cannot both take the last of it.
  books.write(clock(), state => {
    const no = deny({ campaign, trust, grants, manifest, plan, evidence, holdings: before, books: state, now: clock() })
    if (no.length) throw new Denied(no)
    return { type: 'lap', lap: id, plan, kind: campaign.kind }
  })
  let signed
  try {
    signed = signer.sign({ bytes: write(plan), plan, campaign, grants, now: clock() })
  } catch (error) {
    books.move(clock(), id, 'expired') // never signed, so it can never happen
    throw error
  }
  books.move(clock(), id, 'signed', signed)
  return follow({ ...f, id, before })
}

/** Follows a lap to a definite end. Also used after a crash, when `before` is no longer known. */
export async function follow(f: Pick<Flight, 'rail' | 'books' | 'clock' | 'wait'> & { id: string; before?: Holdings }): Promise<Lap> {
  const { rail, books, id, before, clock = Date.now, wait = pause } = f
  const lap = () => books.read().laps.find(l => l.id === id)!
  let now = lap()
  if (now.plan.network !== rail.network) throw new Denied([{ rule: 'network', why: 'this lap belongs to another network' }])
  if (now.state === 'reserved') {
    books.move(clock(), id, 'expired')
    return lap()
  }
  if (now.state === 'signed') {
    // Said before it is done. After a crash we then look for it, and never assume that it was not sent.
    books.move(clock(), id, 'submitted')
    now = lap()
  }
  if (now.state === 'submitted') {
    const found = await settle(now, rail, books, wait)
    if (!found) books.move(clock(), id, 'expired')
    else if (!found.ok) books.move(clock(), id, 'failed', { ledger: found.ledger, feePaid: found.feePaid })
    else
      books.move(clock(), id, 'confirmed', {
        ledger: found.ledger,
        feePaid: found.feePaid,
        ...(found.returned ? { returned: found.returned } : {}),
      })
    now = lap()
  }
  if (now.state === 'confirmed' || now.state === 'failed') {
    const wrong = await account(now, rail, before)
    if (wrong.length) {
      books.stop(clock(), wrong.join('; '))
      return lap()
    }
    if (now.state === 'confirmed') books.move(clock(), id, 'reconciled')
  }
  return lap()
}

/** Null only when it is proven that the payment can never happen: the network has passed its deadline without it. */
async function settle(lap: Lap, rail: Rail, books: Books, wait: (ms: number) => Promise<unknown>): Promise<Found | null> {
  for (let tries = 0; ; tries++) {
    const { found, oldest, newest } = await rail.find(lap.hash!)
    if (found) return found
    if (newest > lap.plan.notAfter + 10) {
      // A provider forgets old payments. If its memory starts after ours was written, "I do not know it" proves nothing.
      if (oldest * 1_000 >= lap.at)
        throw new Error('this provider no longer remembers that far back, so the lap stays open. Ask one with a longer memory')
      return null
    }
    // The same bytes cannot run twice. After a stop they are not sent again, and the deadline ends them.
    if (tries % 5 === 0 && books.read().stopped === null) await rail.send(lap.bytes!).catch(() => {})
    await wait(1_000)
  }
}

/** Do the network's record and the account agree with the plan, to the last unit? */
async function account(lap: Lap, rail: Rail, before?: Holdings): Promise<string[]> {
  const wrong: string[] = []
  const { plan } = lap
  if (lap.feePaid > BigInt(plan.maxFee)) wrong.push(`the fee was ${lap.feePaid}, over the most we offered`)
  if (lap.state === 'confirmed' && lap.returned === null) wrong.push('the network did not say how much came home')
  if (lap.state === 'confirmed' && lap.returned !== null && lap.returned < BigInt(plan.floor))
    wrong.push('less came home than the payment allowed')
  if (!before) return wrong
  const after = await rail.holdings(plan.account)
  const moved = (field: 'usdc' | 'spendableXlm') => BigInt(after[field]) - BigInt(before[field])
  const home = plan.destination === plan.account ? (lap.returned ?? 0n) : 0n
  const wanted = lap.state === 'confirmed' ? home - BigInt(plan.amount) : 0n
  if (moved('usdc') !== wanted) wrong.push(`the account's dollars changed by ${moved('usdc')}, and the lap explains ${wanted}`)
  if (moved('spendableXlm') !== -lap.feePaid)
    wrong.push(`the account's XLM changed by ${moved('spendableXlm')}, and the lap explains ${-lap.feePaid}`)
  return wrong
}

/** After a crash: follows every open lap to its end. Signs nothing new. */
export async function recover(f: Pick<Flight, 'rail' | 'books' | 'clock' | 'wait'>): Promise<Lap[]> {
  const done: Lap[] = []
  for (const lap of f.books.read().laps.filter(isOpen))
    if (lap.plan.network === f.rail.network) done.push(await follow({ ...f, id: lap.id }))
  return done
}
