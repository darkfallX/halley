import { REAL_LOSS } from '@orbit/sdk'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { type Pasted, pasted } from '../lib/account.ts'

const WRONG: Record<Exclude<Pasted['kind'], 'good'>, string> = {
  secret: 'That is a secret key. Never paste it anywhere. We did not send it, and we cleared the field.',
  contract: 'That is a contract. We read accounts, which start with G.',
  unknown: 'That is not a Stellar account. It starts with G and has 56 letters and numbers.',
}
/** The account behind the real loss, named by its transaction, because we never show whose it is. */
export const EXAMPLE_ACCOUNT = REAL_LOSS.tx

/** Asks for an account, and passes on only what is one. `who` is what the page shows already, and may be typed by hand. */
export function Whose({ who, onPick }: { who?: string | undefined; onPick: (who: string) => void }) {
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState<string | null>(null)
  const hint = useId()
  useEffect(() => {
    const asked = who ? pasted(who) : null
    setText(asked?.kind === 'good' && who !== EXAMPLE_ACCOUNT ? asked.who : '')
    setWrong(asked && asked.kind !== 'good' ? WRONG[asked.kind] : null)
  }, [who])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const found = pasted(text)
    if (found.kind === 'good') return onPick(found.who)
    if (found.kind === 'secret') setText('')
    setWrong(WRONG[found.kind])
  }
  return (
    <>
      <form className="ask" onSubmit={submit}>
        <label className="long-field">
          <span className="unseen">Stellar account</span>
          <input
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="G…"
            value={text}
            aria-invalid={!!wrong}
            aria-describedby={hint}
            onChange={e => {
              setText(e.target.value)
              setWrong(null)
            }}
          />
        </label>
        <button className="b" disabled={!text.trim()}>
          Check
        </button>
      </form>
      <p className="hint" id={hint} role={wrong ? 'alert' : undefined}>
        {wrong ?? 'We only read. No wallet and no key.'}
      </p>
      {who !== EXAMPLE_ACCOUNT && (
        <button className="b two small" onClick={() => onPick(EXAMPLE_ACCOUNT)}>
          Try a real one
        </button>
      )}
    </>
  )
}
