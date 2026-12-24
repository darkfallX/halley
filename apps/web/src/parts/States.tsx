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
      <p>This copy is new, so it is making its own test pools. Anything you send waits until they are ready.</p>
      <progress value={now.done} max={now.of} aria-label="Setting up" />
      <small>
        {now.problem
          ? 'The test network did not answer as it should. We keep trying.'
          : `Step ${now.done} of ${now.of}. It takes a minute or two, once.`}
      </small>
    </div>
  )
}

/** For a page about one thing that did not come. "There is no such thing" and "we could not ask" are different answers. */
export const NotHere = ({ of: { lost, error, again }, what, children }: { of: Loaded<unknown>; what: string; children: ReactNode }) => (
  <>
    <h1>{lost ? 'We cannot find it.' : 'No signal.'}</h1>
    {lost ? <p>There is no such {what} here.</p> : <Trouble again={again}>{error}</Trouble>}
    <div className="go">{children}</div>
  </>
)

export const Tx = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="tx" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
)
