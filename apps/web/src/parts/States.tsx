import type { ReactNode } from 'react'
import type { Loaded } from '../lib/api.ts'

/** Shown while something is on its way. Says what we are waiting for. */
export const Waiting = ({ children }: { children: ReactNode }) => <p className="state" role="status"><i className="dot" />{children}</p>

/** Shown when something went wrong, always with a way forward. */
export const Trouble = ({ children, again }: { children: ReactNode; again?: () => void }) => (
  <div className="state trouble" role="alert">
    <p>{children}</p>
    {again && <button className="b two small" onClick={again}>Try again</button>}
  </div>
)

/** For a page about one thing that did not come. "There is no such thing" and "we could not ask" are different answers. */
export const NotHere = ({ of: { lost, error, again }, what, children }: { of: Loaded<unknown>; what: string; children: ReactNode }) => (
  <>
    <h1>{lost ? 'We cannot find it.' : 'No signal.'}</h1>
    {lost ? <p>There is no such {what} here.</p> : <Trouble again={again}>{error}</Trouble>}
    <div className="go">{children}</div>
  </>
)

export const Tx = ({ href, children }: { href: string; children: ReactNode }) => <a className="tx" href={href} target="_blank" rel="noreferrer">{children}</a>
