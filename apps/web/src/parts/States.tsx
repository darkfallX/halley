import type { ReactNode } from 'react'

/** Shown while something is on its way. Says what we are waiting for. */
export const Waiting = ({ children }: { children: ReactNode }) => <p className="state" role="status"><i className="dot" />{children}</p>

/** Shown when something went wrong, always with a way forward. */
export const Trouble = ({ children, again }: { children: ReactNode; again?: () => void }) => (
  <div className="state trouble" role="alert">
    <p>{children}</p>
    {again && <button className="b two small" onClick={again}>Try again</button>}
  </div>
)
export const Tx = ({ href, children }: { href: string; children: ReactNode }) => <a className="tx" href={href} target="_blank" rel="noreferrer">{children}</a>
