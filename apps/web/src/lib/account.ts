import { accountIn } from '@orbit/sdk'

export type Pasted = { kind: 'good'; who: string } | { kind: 'secret' | 'contract' | 'unknown' }

/** Looks at what somebody pasted before anything is sent. A secret key must never leave the page, not even in its address. */
export function pasted(text: string): Pasted {
  const word = text.trim()
  if (/\bS[A-Z2-7]{55}\b/i.test(word)) return { kind: 'secret' }
  const who = accountIn(word)
  if (who) return { kind: 'good', who }
  return { kind: /\bC[A-Z2-7]{55}\b/.test(word) ? 'contract' : 'unknown' }
}
