import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { Code } from './Code.tsx'
import { Paste } from './Paste.tsx'

export const STEPS: [what: string, how: string][] = [
  ['Unpack it', 'You get a folder called halley-addon. Keep it where it is.'],
  ['Open your add-ons', 'Type chrome://extensions in the address bar, or edge://extensions in Edge. Switch on Developer mode.'],
  ['Load the folder', 'Press Load unpacked, and choose halley-addon.'],
  ['Open your exchange again', 'Then swap as you always do.'],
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

const WAYS: [name: string, title: string, about: string, what: () => ReactNode][] = [
  [
    'In your browser',
    'Swap where you always do',
    'It works at Soroswap and Aquarius, in Chrome, Edge and Brave on a computer. It holds no key.',
    () => (
      <>
        <ol className="tasks">
          {STEPS.map(([what]) => (
            <li key={what}>
              <b>{what}</b>
            </li>
          ))}
        </ol>
        <div className="go">
          <Link className="b" to="/addon#install">
            Get the add-on
          </Link>
          <Link className="b two" to="/addon">
            Try it here first
          </Link>
        </div>
      </>
    ),
  ],
  [
    'By hand',
    'Paste a swap before you sign it',
    'We raise its minimum to the real price. If less would arrive, Stellar cancels it.',
    Paste,
  ],
  [
    'In your app',
    'One call before the signature',
    'No account, no key, and nothing else to install.',
    () => (
      <>
        <Code text={inCode()} name="TypeScript" />
        <div className="go">
          <Link className="b" to="/build#app">
            Install it
          </Link>
          <Link className="b two" to="/size">
            Ask before you send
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
        <h2>Three ways to use it</h2>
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
            <p>{about}</p>
            <What />
          </div>
        ))}
      </div>
    </>
  )
}
