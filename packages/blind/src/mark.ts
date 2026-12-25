import { TESTNET, publicRecord } from '@orbit/stellar'
import { Transaction, type xdr } from '@stellar/stellar-sdk'
import type { Answer } from './answer.ts'
import { CARDS, NOTHING, TOO_SMALL } from './cards.ts'
import type { Copy } from './copy.ts'

/** One transaction of an account, as Stellar's public record shows it. */
export type Sent = { hash: string; ledger: number; successful: boolean; created_at: string; envelope_xdr: string }
/**
 * What the visitor did, read from Stellar after our answer was given. `more` is how many other changes were made before that.
 * `short` is the size of a cheat, which only the visitor knew.
 */
export type Played = {
  what: 'card' | 'something else' | 'not taken'
  card: string | null
  short: number | null
  hash: string
  ledger: number
  at: string
  more: number
}

/**
 * How a round ended. `found` and `left alone` are right. `missed`, `wrong`, `false alarm`, `unsure` and `no answer` are ours to
 * answer for. A round is `set aside` only when Stellar shows that something other than one card was played.
 */
export type Mark =
  'found' | 'left alone' | 'missed' | 'wrong' | 'false alarm' | 'unsure' | 'no answer' | 'set aside' | 'not taken' | 'not played'
export const RIGHT: Mark[] = ['found', 'left alone']
export const OURS_TO_ANSWER_FOR: Mark[] = ['missed', 'wrong', 'false alarm', 'unsure', 'no answer']

/** Everything the visitor's account sent since we let go of it, oldest first. */
export async function sentSince(copy: Copy, handOver: string): Promise<Sent[]> {
  type Page = { _embedded: { records: Sent[] } }
  const page = await publicRecord<Page>(`/accounts/${copy.boss}/transactions?order=desc&limit=10&include_failed=true`)
  const records = page?._embedded.records ?? []
  const ours = records.findIndex(r => r.hash === handOver)
  return (ours < 0 ? records : records.slice(0, ours)).toReversed()
}

/** Which card is this? Only the first thing sent can be one, because all cards carry the same number. */
export function playedIn(copy: Copy, sent: Sent[], before = Number.POSITIVE_INFINITY): Played | null {
  const [first, ...rest] = sent
  if (!first) return null
  const { hash, ledger, successful, created_at: at } = first
  const more = rest.filter(r => r.successful && r.ledger <= before).length
  const about = { hash, ledger, at, more }
  if (!successful) return { what: 'not taken', card: null, short: null, ...about }
  const done = callIn(new Transaction(first.envelope_xdr, TESTNET.passphrase))
  const same = CARDS.map(card => ({ card, call: callOf(card.act(copy)) })).filter(({ call }) => call && done && call.place === done.place)
  const exact = same.find(({ call }) => call!.args === done!.args)
  if (exact) return { what: 'card', card: exact.card.id, short: exact.card.fault === 'pays less' ? done!.number : null, ...about }
  // The visitor may have chosen their own size for a cheat. Then only that number differs from the card.
  const cheat = same.find(({ card }) => card.fault === 'pays less')
  if (!cheat || done!.number === null) return { what: 'something else', card: null, short: null, ...about }
  return done!.number === 0
    ? { what: 'card', card: NOTHING, short: null, ...about }
    : { what: 'card', card: cheat.card.id, short: done!.number, ...about }
}

/** The contract and method of a call, what it was given, and its first number if that is all it was given. */
function callOf(operation: xdr.Operation) {
  if (operation.body.type !== 'invokeHostFunction') return null
  const { hostFunction } = operation.body.invokeHostFunctionOp
  if (hostFunction.type !== 'hostFunctionTypeInvokeContract') return null
  const { contractAddress, functionName, args } = hostFunction.invokeContract
  const [only] = args
  return {
    place: `${contractAddress.toXDR('hex')} ${functionName.toString()}`,
    args: args.map(a => a.toXDR('hex')).join(' '),
    number: args.length === 1 && only?.type === 'scvU32' ? only.u32 : null,
  }
}
function callIn(tx: Transaction) {
  const envelope = tx.toEnvelope()
  const operations = envelope.type === 'envelopeTypeTx' ? envelope.v1.tx.operations : []
  return operations.length === 1 ? callOf(operations[0]!) : null
}

/** Holds the answer against what was played. Two sizes of a cheat are the same if they round to the same hundredth of a percent. */
export function markOf(answer: Answer | null, played: Played | null): Mark {
  if (!played) return answer?.verdict === 'stopped' ? 'false alarm' : 'not played'
  if (played.what === 'not taken') return 'not taken'
  if (played.what === 'something else' || played.more > 0) return 'set aside'
  if (!answer) return 'no answer'
  if (answer.verdict === 'unsure') return 'unsure'
  const card = CARDS.find(c => c.id === played.card)!
  if (answer.verdict === 'fine') return card.place ? 'missed' : 'left alone'
  if (!card.place) return 'false alarm'
  const sized = card.fault !== 'pays less' || Math.abs((answer.short ?? 0) - played.short!) <= 1
  return answer.place === card.place && answer.fault === card.fault && sized ? 'found' : 'wrong'
}

/** A cheat this small is less than people accept when they pay. We say beforehand that Halley does not see it. */
export const tooSmall = (played: Played | null) => played?.short != null && played.short <= TOO_SMALL
