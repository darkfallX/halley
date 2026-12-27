import type { MaySend } from '@orbit/sdk'
import type { ReactNode } from 'react'
import { ago, coins } from '../lib/format.ts'
import type { standing } from '../lib/limits.ts'
import { atomsOf } from '../lib/ask.ts'
import { Trouble } from './States.tsx'

/** One very large word, and what it means below it. Only "wait" is red. */
export const Big = ({ word, kind = '', children }: { word: string; kind?: 'go' | 'wait' | 'quiet' | ''; children?: ReactNode }) => (
  <div className={`answer ${kind}`} aria-live="polite">
    <strong key={word}>{word}</strong>
    {children}
  </div>
)

/** The one question before a payment, answered for the real network. It never guesses about an amount that nobody asked about. */
export function Verdict({
  said,
  may,
  now,
  atoms,
  asking,
  error,
}: {
  said: MaySend | null
  may: ReturnType<typeof standing>
  now: number
  atoms: bigint
  asking: boolean
  error: string | null
}) {
  if (asking)
    return (
      <Big word="Asking" kind="quiet">
        <p>Every place is asked for exactly this amount.</p>
      </Big>
    )
  if (!atoms)
    return (
      <Big word="How much?" kind="quiet">
        <p>Type an amount first.</p>
      </Big>
    )
  if (!said || !may)
    return (
      <Big word={error ? 'No answer.' : 'Ask.'} kind="quiet">
        {error ? <Trouble>{error}</Trouble> : <p>We have not asked about {coins(atoms)} yet.</p>}
      </Big>
    )
  const asked = ago(said.at, now)
  const { to } = said.question
  if (may === 'go')
    return (
      <Big word="Go." kind="go">
        <p>
          About {coins(atomsOf(said.arrives!), 2)} {to} would arrive, through {said.place}.
        </p>
        <small>
          Accept no less than {coins(atomsOf(said.atLeast!), 2)}. A quote from {asked}, not a promise.
        </small>
      </Big>
    )
  if (may === 'wait')
    return (
      <Big word="Wait." kind="wait">
        <p>{said.why}</p>
        <small>Asked {asked}.</small>
      </Big>
    )
  if (may === 'too old')
    return (
      <Big word="Ask again." kind="quiet">
        <p>It was a go, but that only holds for a minute.</p>
      </Big>
    )
  return (
    <Big word="Cannot tell." kind="quiet">
      <p>{said.why}</p>
      <small>That is about what we could find out. It does not mean the money would be lost.</small>
    </Big>
  )
}
