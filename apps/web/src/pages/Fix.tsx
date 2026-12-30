import { Link } from 'react-router'
import { Euros } from '../parts/Euros.tsx'
import { Paste } from '../parts/Paste.tsx'
import { Tx } from '../parts/States.tsx'
import { Thirty } from '../parts/Thirty.tsx'

/** A swap that nobody signed yet, with the real price in it as its minimum. */
export default function Fix() {
  return (
    <main className="page">
      <section className="pay">
        <h1>Fix a swap before you sign</h1>
        <p className="big">We raise its minimum to the real price.</p>
        <Paste />
      </section>
      <div className="sheets">
        <Euros />
        <Thirty />
        <section className="sheet">
          <h2>Or without pasting</h2>
          <ul className="rows">
            <li>
              <div>
                <h3>In your browser</h3>
                <p>By itself, on Soroswap and Aquarius.</p>
              </div>
              <Link className="b" to="/addon">
                Try the add-on
              </Link>
            </li>
            <li>
              <div>
                <h3>In your app</h3>
                <p>One call. No key.</p>
              </div>
              <Link className="b two" to="/build#app">
                See the code
              </Link>
            </li>
            <li>
              <div>
                <h3>In a wallet</h3>
                <p>Our copy of Varial, once called Freighter.</p>
              </div>
              <Tx href="https://github.com/darkfallX/halley/tree/main/examples/varial">Build it yourself</Tx>
            </li>
          </ul>
          <details>
            <summary>What the wallet shows</summary>
            <figure className="shot">
              <img
                src="/wallet.webp"
                width="688"
                height="1248"
                loading="lazy"
                alt="The wallet's signing screen with the fair minimum on it"
              />
            </figure>
          </details>
        </section>
      </div>
    </main>
  )
}
