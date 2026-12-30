import { Link } from 'react-router'
import { Code } from '../parts/Code.tsx'
import { inCode } from '../parts/Get.tsx'
import { Euros } from '../parts/Euros.tsx'
import { Paste } from '../parts/Paste.tsx'
import { Tx } from '../parts/States.tsx'
import { Thirty } from '../parts/Thirty.tsx'

/** A swap that nobody signed yet, with the real price in it as its minimum. */
export default function Fix() {
  return (
    <main className="page">
      <section className="pay">
        <h1>Fix a swap before you sign it.</h1>
        <p className="big">Paste it here. We raise its minimum to the real price. If less would arrive, Stellar cancels it.</p>
        <Paste />
      </section>
      <div className="sheets">
        <Thirty />
        <Euros />
        <section className="sheet">
          <h2>In your browser</h2>
          <p>The add-on does this by itself. Press Swap on Soroswap or Aquarius, and your wallet opens with a fair minimum.</p>
          <div className="go">
            <Link className="b" to="/addon">
              Try the add-on
            </Link>
          </div>
        </section>
        <section className="sheet">
          <h2>In a wallet</h2>
          <p>
            We put it on the signing screen of a copy of Varial, the Stellar wallet that used to be called Freighter. You see what the app
            asks for, what your money is worth, and one switch.
          </p>
          <figure className="shot">
            <img
              src="/wallet.webp"
              width="688"
              height="1248"
              loading="lazy"
              alt="The wallet's signing screen with the fair minimum on it"
            />
          </figure>
          <div className="go">
            <Tx href="https://github.com/darkfallX/halley/tree/main/examples/varial">Build it yourself</Tx>
          </div>
        </section>
        <section className="sheet">
          <h2>In your app</h2>
          <p>One call before you sign. It has no dependencies, and it needs no key.</p>
          <Code text={inCode()} name="TypeScript" />
          <div className="go">
            <Link className="b two" to="/build#app">
              Install it
            </Link>
          </div>
        </section>
      </div>
    </main>
  )
}
