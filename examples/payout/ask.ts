import { formatUnits } from '@orbit/domain'
import type { Halley } from '@orbit/sdk'

export type Payout = { from: string; to: string; amount: string }
export type Answer =
  | { pay: true; through: string; expect: string; loss: string; note: string }
  | { pay: false; why: string; next: 'wait' | 'send less' | 'do not send'; most?: string }

/** An answer older than this says nothing about now. */
const FRESH_MS = 60_000

/**
 * The question to ask before a payout: can this much go this way, now? It looks at the real network and sends nothing.
 * "Halley cannot tell" is never a yes. Whoever pays decides what to do about it, and this example waits.
 */
export async function mayPay(halley: Pick<Halley, 'capacity'>, { from, to, amount }: Payout, now = Date.now): Promise<Answer> {
  const asked = await halley.capacity({ network: 'mainnet', from, to, amount }).catch((error: Error) => error)
  if (asked instanceof Error) return { pay: false, next: 'wait', why: `Halley did not answer: ${asked.message}` }
  const { report } = asked
  if (now() - Date.parse(report.at) > FRESH_MS) return { pay: false, next: 'wait', why: 'the answer is too old' }

  const units = (atoms: string) => formatUnits(BigInt(atoms), 7)
  const best = report.candidates.find(c => c.id === report.best)
  if (best?.asked?.verdict === 'pass' && best.asked.returned)
    return {
      pay: true,
      through: best.name,
      expect: units(best.asked.returned),
      loss:
        best.asked.lossBps === null
          ? 'not compared with'
          : `${(Math.abs(best.asked.lossBps) / 100).toFixed(2)}% ${best.asked.lossBps < 0 ? 'above' : 'below'}`,
      note: 'This was a quote. Put the least you accept inside the payment itself, so that the network enforces it.',
    }

  // No way passed. One that nobody could check may still be fine, so that is a reason to wait, not to give up.
  if (!report.candidates.length || report.candidates.some(c => c.asked?.verdict === 'unknown'))
    return { pay: false, next: 'wait', why: report.problems[0] ?? 'some places could not be checked' }
  const why = report.candidates.map(c => `${c.name}: ${c.asked?.why ?? 'not possible'}`).join('; ')
  const most = report.candidates.reduce((top, c) => (BigInt(c.largestPassing ?? 0) > top ? BigInt(c.largestPassing!) : top), 0n)
  return most ? { pay: false, next: 'send less', why, most: units(most.toString()) } : { pay: false, next: 'do not send', why }
}
