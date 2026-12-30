import { REAL_LOSS, halleysMinimum } from '@orbit/sdk'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { Code } from './Code.tsx'
import { Paste } from './Paste.tsx'
import { cents } from './Week.tsx'

export const STEPS: [what: string, how?: string][] = [
  ['Unpack it', 'Keep the folder halley-addon.'],
  ['Open your add-ons', 'Type chrome://extensions, edge://extensions or brave://extensions. Switch on Developer mode.'],
  ['Load the folder', 'Press Load unpacked, and choose halley-addon.'],
  ['Open your exchange again'],
]
export const Download = ({ children = 'Download the add-on' }: { children?: string }) => (
  <a className="b" href="/halley-addon.zip" download>
    {children}
  </a>
)
/** The build writes the front page where there is no address yet. The visitor's own browser fills it in. */
const site = () => (typeof location === 'undefined' ? '' : location.origin)
export const inCode = () => `import { Halley } from 'halley-sdk'

const halley = new Halley('${site()}')
const { transaction, answer, why } = await halley.protect(unsigned)

// No fresh price, so nothing changed. Don't sign yet.
if (answer === 'cannot tell') throw new Error(why)

// Sign \`transaction\` in place of the one you had.`

/** What Halley says beside a swap, with the numbers of 24 December. */
const Says = () => (
  <div className="says">
    <header>
      <span>Halley</span>
      <span>24 Dec</span>
    </header>
    <strong>{cents(halleysMinimum(REAL_LOSS.fair)).slice(1)} USDC, or nothing.</strong>
    <dl>
      <dt>{cents(REAL_LOSS.paid).slice(1)} EURC is worth</dt>
      <dd>{cents(REAL_LOSS.fair).slice(1)}</dd>
      <dt>The site accepts</dt>
      <dd>{cents(REAL_LOSS.minimum).slice(1)}</dd>
    </dl>
  </div>
)

const WAYS: [name: string, title: string, about: string | null, what: () => ReactNode][] = [
  [
    'In your browser',
    'Soroswap and Aquarius',
    'Chrome, Edge and Brave, on a computer.',
    () => (
      <>
        <Says />
        <div className="go">
          <Link className="b" to="/addon#install">
            Get the add-on
          </Link>
          <Link className="b two" to="/addon">
            Try a swap
          </Link>
        </div>
      </>
    ),
  ],
  ['By hand', 'Paste a swap before you sign it', null, Paste],
  [
    'In your app',
    'One call before the signature',
    null,
    () => (
      <>
        <Code text={inCode()} name="TypeScript" />
        <div className="go">
          <Link className="b" to="/build#app">
            Install it
          </Link>
          <Link className="b two" to="/size">
            Get a quote
          </Link>
        </div>
      </>
    ),
  ],
]

/** The three ways to use it. All three lie on the same card, so that nothing below it moves when somebody picks another. */
export function Get() {
  const [way, setWay] = useState(0)
  return (
    <>
      <div>
        <h2>Use Halley</h2>
        <div className="pick" role="group" aria-label="Where you swap">
          {WAYS.map(([name], nth) => (
            <button key={name} aria-pressed={nth === way} onClick={() => setWay(nth)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="card">
        {WAYS.map(([name, title, about, What], nth) => (
          <div key={name} className={nth === way ? 'on' : undefined}>
            <h3>{title}</h3>
            {about && <p>{about}</p>}
            <What />
          </div>
        ))}
      </div>
    </>
  )
}
