import type { ReactNode } from 'react'
import { type Loaded, useStatus } from '../lib/api.ts'

/** Shown while something is on its way. Says what we are waiting for. */
export const Waiting = ({ children }: { children: ReactNode }) => (
  <p className="state" role="status">
    <i className="dot" />
    {children}
  </p>
)

/** Shown when something went wrong, always with a way forward. */
export const Trouble = ({ children, again }: { children: ReactNode; again?: () => void }) => (
  <div className="state trouble" role="alert">
    <p>{children}</p>
    {again && (
      <button className="b two small" onClick={again}>
        Try again
      </button>
    )}
  </div>
)

/** A new copy of Halley makes its own test pools first. Nothing in the test world works until it has them. */
export function SettingUp() {
  const now = useStatus().data?.settingUp
  if (!now) return null
  return (
    <div className="state setup" role="status">
      <p>Making new test pools. Anything you send waits for them.</p>
      <progress value={now.done} max={now.of} aria-label="Setting up" />
      <small>{now.problem ? 'The test network did not answer. We keep trying.' : `Step ${now.done} of ${now.of}. A minute or two.`}</small>
    </div>
  )
}

/** For a page about one thing that did not come. "There is no such thing" and "we could not ask" are different answers. */
export const NotHere = ({ of: { lost, error, again }, what, children }: { of: Loaded<unknown>; what: string; children: ReactNode }) => (
  <>
    <h1>{lost ? 'Not found' : 'No signal'}</h1>
    {lost ? <p>There is no such {what} here.</p> : <Trouble again={again}>{error}</Trouble>}
    <div className="go">{children}</div>
  </>
)

/** "10 USDC → 9 EURC" for the eye, and a word for the ear. */
export const Became = () => (
  <>
    <span aria-hidden="true">→</span>
    <span className="unseen">brought</span>
  </>
)

export const Tx = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="tx" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
)
