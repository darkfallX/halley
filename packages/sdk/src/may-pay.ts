import type { Halley, MaySend, SendQuestion } from './index.ts'

/**
 * What a payment needs. Put `atLeast` into it, so that the network itself refuses anything worse. A place with a `contract`
 * is traded with by calling that contract. A path payment does not go there, but through Stellar's own exchange.
 */
type Terms = { place: string; contract: string | null; path: NonNullable<MaySend['path']>; arrives: string; atLeast: string; why: string }
export type MayPay = ({ pay: true } & Terms) | { pay: false; why: string }

const no = (why: string): MayPay => ({ pay: false, why })
/** What Halley uses when nobody names a limit, in percent. */
const USUAL_LOSS = '0.5'
/** An answer holds for a minute. The rest is for clocks that do not agree. */
const LONGEST = 90_000

/** Is this an answer to our very question, and does it fit together? */
function sound({ question, place, contract, path, arrives, atLeast }: MaySend, { from, to, amount, maxLoss = USUAL_LOSS }: SendQuestion) {
  const asked = question?.from === from && question.to === to && Number(question.amount) === Number(amount)
  const way = Array.isArray(path) && path.length > 1 && path.every(c => typeof c?.code === 'string' && (c.issuer || c.code === 'XLM'))
  return (
    asked &&
    question.maxLoss === Number(maxLoss) &&
    !!place &&
    (contract === null || typeof contract === 'string') &&
    way &&
    path[0]!.code === from &&
    path.at(-1)!.code === to &&
    Number(atLeast) > 0 &&
    Number(atLeast) <= Number(arrives)
  )
}

/**
 * The question to ask before a payout: may this much go this way, now? Only a "go" that still holds is a yes. A "wait", a
 * "cannot tell", a silent server and an answer that makes no sense all mean: do not pay yet.
 */
export async function mayPay(halley: Pick<Halley, 'maySend'>, payout: SendQuestion, now = Date.now, patience = 45_000): Promise<MayPay> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const silence = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error('it took too long')), patience)
  })
  const said = await Promise.race([halley.maySend(payout), silence]).catch((error: Error) => error)
  clearTimeout(timer)
  if (said instanceof Error) return no(`Halley did not answer: ${said.message}`)
  if (said?.answer !== 'go') return no(typeof said?.why === 'string' ? said.why : 'Halley sent something we do not understand')
  if (!sound(said, payout)) return no('Halley sent something we do not understand')
  const left = Date.parse(said.validUntil) - now()
  if (!(left > 0)) return no('that answer is too old')
  if (left > LONGEST) return no('that answer claims to hold for too long, or a clock is wrong')
  const { place, contract, path, arrives, atLeast, why } = said
  return { pay: true, place: place!, contract, path: path!, arrives: arrives!, atLeast: atLeast!, why }
}
