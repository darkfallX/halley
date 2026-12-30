import { type Key, type Round, newKey, sendCard, signCard } from '@orbit/sdk'
import { useEffect, useState } from 'react'
import { halley, isLost, plainly } from './api.ts'
import { EXAMPLE } from '../words.ts'
import { PARTS, partOf } from './ring.ts'
import { isOurBrowser } from './ours.ts'

/** What can be broken: the parts of the ring in their order, then nothing at all. Each way is one prepared change. */
export const BREAKS: { part: string; ways: [card: string, name: string][] }[] = [
  {
    part: PARTS[0],
    ways: [
      ['price-1-lies', 'Price 1 lies'],
      ['price-2-lies', 'Price 2 lies'],
      ['price-1-silent', 'Price 1 goes silent'],
      ['price-2-silent', 'Price 2 goes silent'],
    ],
  },
  { part: PARTS[1], ways: pool('a') },
  { part: PARTS[2], ways: [['euro-frozen', 'Freeze it']] },
  { part: PARTS[3], ways: pool('c') },
  { part: PARTS[4], ways: [['dollar-frozen', 'Freeze it']] },
  { part: 'Nothing', ways: [['nothing', 'Break nothing']] },
]
function pool(letter: 'a' | 'c'): [string, string][] {
  return [
    [`pool-${letter}-pays-less`, 'Let it pay less'],
    [`pool-${letter}-empty`, 'Empty it'],
    [`pool-${letter}-frozen`, 'Freeze it'],
  ]
}
export const cheats = (card: string) => card.endsWith('pays-less')

/** What a visitor did to a copy. The browser sends the change straight to Stellar. */
export type Choice = { card: string; cheat: number | null }
export type Mine = Choice & { hash: string; ledger: number }

/** The keys of copies that were taken in this tab. They are never written down, so a reload lets go of them. */
const keys = new Map<string, Key>()
export const holds = (id: string) => keys.has(id)
/** What a visitor chose before the copy was theirs. It is known in this tab only, and used once. */
const chosen = new Map<string, Choice>()
export function firstChoice(id: string): Choice | null {
  return chosen.get(id) ?? null
}
const saved = (id: string) => `halley-round-${id}`
export function myChoice(id: string): Mine | null {
  try {
    return JSON.parse(sessionStorage.getItem(saved(id)) ?? 'null') as Mine | null
  } catch {
    return null
  }
}

/** Makes a key right here and takes a copy with its public half. What will be done to it stays here. */
export async function takeCopy(card: string | null = null): Promise<string> {
  const key = await newKey().catch(() => {
    throw new Error('This browser is too old to make a key. A newer one can, or run the exam from a terminal.')
  })
  const { id } = await halley.takeCopy(key.account, isOurBrowser())
  keys.set(id, key)
  if (card) chosen.set(id, { card, cheat: null })
  return id
}

export async function breakIt(round: Round, { card, cheat }: Choice): Promise<Mine> {
  chosen.delete(round.id)
  const [key, prepared] = [keys.get(round.id), round.cards?.find(c => c.card === card)]
  if (!key || !prepared) throw new Error('This copy is not yours to break.')
  const signed = await signCard(prepared, key, cheat)
  const { ledger } = await sendCard(signed)
  const mine = { card, cheat, hash: signed.hash, ledger }
  keys.delete(round.id)
  try {
    sessionStorage.setItem(saved(round.id), JSON.stringify(mine))
  } catch {} // then a reload forgets it, and nothing else is lost
  return mine
}

/** Follows a round. The server holds each question until there is something newer. */
export function useRound(id: string) {
  const [state, setState] = useState<{ round: Round | null; error: string | null; lost: boolean }>({
    round: null,
    error: null,
    lost: false,
  })
  const [asked, again] = useState(0)
  useEffect(() => {
    let gone = false
    const follow = async () => {
      for (let [after, fails] = [0, 0]; !gone; ) {
        try {
          // The example is a completed public test, available even on a fresh installation.
          const round =
            id === EXAMPLE
              ? ((await import('../../../../evidence/exam/pool-c.json')).default.rounds[0] as Round)
              : await halley.round(id, { after })
          if (gone) return
          setState({ round, error: null, lost: false })
          if (round.state === 'over') return
          ;[after, fails] = [round.version, 0]
        } catch (error) {
          if (gone) return
          fails++
          if (isLost(error) || fails > 5) return setState(old => ({ ...old, error: plainly(error), lost: isLost(error) }))
          await new Promise(done => setTimeout(done, 1_000 * fails))
        }
      }
    }
    void follow()
    return () => {
      gone = true
    }
  }, [id, asked])
  return { ...state, data: state.round, again: () => again(n => n + 1) }
}

const NAMES: Record<string, string> = {
  'pool-a-empty': 'emptied Pool A',
  'pool-c-empty': 'emptied Pool C',
  'pool-a-frozen': 'froze Pool A',
  'pool-c-frozen': 'froze Pool C',
  'dollar-frozen': 'froze the dollar',
  'euro-frozen': 'froze the euro',
  'price-1-silent': 'silenced Price 1',
  'price-2-silent': 'silenced Price 2',
  'price-1-lies': 'made Price 1 lie',
  'price-2-lies': 'made Price 2 lie',
  nothing: 'changed nothing',
}
/** "made Pool C pay 48.47% less", after "You" or "Somebody". */
export function deed(card: string, short: number | null): string {
  if (NAMES[card]) return NAMES[card]
  return `made ${card.startsWith('pool-a') ? 'Pool A' : 'Pool C'} pay ${short === null ? '' : `${(short / 100).toFixed(2)}% `}less`
}

export const GOOD: string[] = ['found', 'left alone']
/** Says who is right. If Halley is wrong, that comes first and as large as everything else. */
export function verdict(r: Round, mine: Mine | null): { title: string; fact: string; more: string } {
  const answer = r.answer?.answer
  const [card, short] = r.played?.card ? [r.played.card, r.played.short] : [mine?.card ?? null, mine?.cheat ?? null]
  const who = mine ? 'You' : r.ours ? 'We' : 'Somebody'
  const did = card ? `${who} ${deed(card, short)}.` : ''
  if (!answer) {
    if (r.mark === 'not played') return { title: 'Nobody broke it.', fact: 'The dollar kept coming home.', more: 'The copy is closed now.' }
    return {
      title: 'Our own fault.',
      fact: r.problem ?? 'Something on our side broke down.',
      more: `${did} We gave no answer, and that counts against us.`,
    }
  }
  if (!r.mark && !card) return { title: answer.says, fact: '', more: 'Now we read on Stellar what was really done.' }
  if (r.mark === 'set aside' || r.mark === 'not taken')
    return { title: answer.says, fact: 'This round does not count.', more: 'Stellar shows something else than one prepared change.' }
  const seconds = r.played && Math.max(0, (Date.parse(answer.at) - Date.parse(r.played.at)) / 1_000)
  const time = seconds === null ? '' : seconds < 2 ? ', within two seconds' : `, ${Math.round(seconds)} seconds after the change`
  if (r.mark && !GOOD.includes(r.mark)) {
    const small = r.mark === 'missed' && short !== null && short <= 50
    return {
      title: small ? 'It got past us.' : `${who} fooled it.`,
      fact: did,
      more: small
        ? `Halley said: "${answer.says}" We warned you beforehand: under half a percent is less than people mind.`
        : `Halley said: "${answer.says}" That is wrong, and it counts as wrong.`,
    }
  }
  return { title: answer.says, fact: r.mark ? `${did} Halley got it right${time}.` : did, more: '' }
}

/** "Pool C is frozen. The issuer of the dollar no longer lets it take or pay any." is one large sentence, and the reason below it. */
export function headline(says: string): [string, string] {
  const end = says.search(/[.!?] (?=[A-Z0-9])/)
  return end < 0 ? [says, ''] : [says.slice(0, end + 1), says.slice(end + 2)]
}

/**
 * How the ring stands in a round. It breaks where Halley says, and once Stellar shows that Halley was wrong, where it really broke.
 */
export function ringOf(r: Round): { at: number | 'round' | 'lost'; broken: number | null } {
  const wrong = r.mark && r.played && !GOOD.includes(r.mark)
  const answer = r.answer?.answer
  if (answer || r.state === 'over') {
    const broken = partOf(wrong ? r.played!.card : answer?.place)
    if (broken !== null) return { at: 0, broken }
    return { at: answer && answer.verdict !== 'unsure' ? PARTS.length : r.mark === 'not played' ? 0 : 'lost', broken }
  }
  return { at: r.refusedAt ? 'lost' : r.changedAt ? 'round' : 0, broken: null }
}
