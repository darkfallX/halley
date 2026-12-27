import { useRef, useState } from 'react'
import type { SendQuestion } from '@orbit/sdk'
import { halley, plainly } from './api.ts'

/** Only a read. Give the payer a chance to ask again while the server finishes its own checks. */
export const quote = (question: SendQuestion) => halley.maySend(question, AbortSignal.timeout(20_000))

/** An amount as people type it, "1,000.50", or null when it is none. */
export function amountIn(text: string): string | null {
  const plain = text.replaceAll(',', '').trim()
  return /^\d{1,7}(\.\d{1,7})?$/.test(plain) && atomsOf(plain) > 0n ? plain : null
}
export const atomsOf = (amount: string) => {
  const [whole, rest = ''] = amount.split('.')
  return BigInt(whole!) * 10_000_000n + BigInt(rest.padEnd(7, '0'))
}

/** Asks, and forgets an answer that comes after a newer question. */
export function useAnswer<Question, T>(get: (question: Question) => Promise<T>) {
  const [state, setState] = useState<{ answer: T | null; asking: boolean; error: string | null }>({
    answer: null,
    asking: false,
    error: null,
  })
  const newest = useRef(0)
  /** Says whether this was still the newest question when its answer came. */
  const ask = async (question: Question) => {
    const turn = ++newest.current
    setState(old => ({ ...old, asking: true, error: null }))
    const next = await get(question).then(
      answer => ({ answer, asking: false, error: null }),
      error => ({ answer: null, asking: false, error: plainly(error) }),
    )
    if (turn !== newest.current) return false
    setState(next)
    return next.error === null
  }
  return { ...state, ask }
}
