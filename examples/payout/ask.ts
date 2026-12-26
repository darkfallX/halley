import type { Halley, MaySend, SendQuestion } from '@orbit/sdk'

/** What a payment needs. Put `atLeast` into it, so that the network itself refuses anything worse. */
type Terms = { place: string; path: NonNullable<MaySend['path']>; arrives: string; atLeast: string; why: string }
export type Answer = ({ pay: true } & Terms) | { pay: false; why: string }

const no = (why: string): Answer => ({ pay: false, why })

/**
 * The question to ask before a payout: may this much go this way, now? Only a "go" that still holds is a yes. A "wait", a
 * "cannot tell", a silent server and an answer that makes no sense all mean: do not pay yet.
 */
export async function mayPay(halley: Pick<Halley, 'maySend'>, payout: SendQuestion, now = Date.now, patience = 45_000): Promise<Answer> {
  const silence = new Promise<never>((_, fail) => setTimeout(() => fail(new Error('it took too long')), patience).unref())
  const said = await Promise.race([halley.maySend(payout), silence]).catch((error: Error) => error)
  if (said instanceof Error) return no(`Halley did not answer: ${said.message}`)
  if (said?.answer !== 'go') return no(typeof said?.why === 'string' ? said.why : 'Halley sent something we do not understand')
  const { question, place, path, arrives, atLeast, why, validUntil } = said
  const same = question?.from === payout.from && question.to === payout.to && Number(question.amount) === Number(payout.amount)
  if (!same || !place || !path?.length || !(Number(atLeast) > 0) || !arrives) return no('Halley sent something we do not understand')
  return now() < Date.parse(validUntil) ? { pay: true, place, path, arrives, atLeast: atLeast!, why } : no('that answer is too old')
}
