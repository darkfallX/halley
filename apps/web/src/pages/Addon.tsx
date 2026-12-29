import kept from '../../../../evidence/swaps/addon.json'
import { Link } from 'react-router'
import { explorer } from '../lib/format.ts'
import { Practice } from '../parts/Practice.tsx'
import { Tx } from '../parts/States.tsx'
import { about } from '../parts/Week.tsx'

const { without, withHalley, worth, aquarius } = kept
const STEPS: [what: string, how: string][] = [
  ['Unpack it', 'You get a folder called halley-addon. Keep it where it is.'],
  ['Open your add-ons', 'Type chrome://extensions in the address bar, or edge://extensions in Edge. Switch on Developer mode.'],
  ['Load the folder', 'Press Load unpacked, and choose halley-addon.'],
  ['Open your exchange again', 'Then swap as you always do.'],
]

/** The add-on: try it here, see what it did on a real site, and get it. */
export default function Addon() {
  const isHere = document.documentElement.dataset.halley === 'on'
  return (
    <main className="page">
      <section className="pay">
        <h1>
          Swap where you always do. <br />
          Halley checks the price.
        </h1>
        <p>
          Add it to your browser once. When you press Swap, it raises your minimum to the real price before your wallet opens. If less would
          arrive, Stellar cancels the swap.
        </p>
        <Practice />
        <div className="go">
          <a className="b two" href="#install">
            Get the add-on
          </a>
        </div>
      </section>
      <div className="sheets">
        <section className="sheet" id="real">
          <h2>On Soroswap's own site</h2>
          <p>
            We pressed Swap there twice, on its test site, with test money. Its pool pays {about(without.got)} lumens for{' '}
            {about(without.paid)} dollars that are worth about {about(worth)}.
          </p>
          <dl className="facts">
            <div>
              <dt>Without Halley</dt>
              <dd>
                {about(without.got)} XLM
                <small>
                  came for {about(without.paid)} dollars. The swap went through.{' '}
                  <Tx href={explorer.testnet(without.tx)}>See it on Stellar</Tx>
                </small>
              </dd>
            </div>
            <div>
              <dt>With Halley</dt>
              <dd>
                Cancelled
                <small>
                  At least {about(withHalley.minimum)} XLM was asked for. The dollars stayed.{' '}
                  <Tx href={explorer.testnet(withHalley.tx)}>See it on Stellar</Tx>
                </small>
              </dd>
            </div>
          </dl>
          <figure className="shot wide">
            <img
              src="/addon.webp"
              width="1059"
              height="717"
              loading="lazy"
              alt="Soroswap's test site says that something went wrong. Beside it, Halley says why: 91.09 XLM, or nothing."
            />
            <figcaption>The site only says that something went wrong. Halley says why.</figcaption>
          </figure>
          <p>
            Aquarius too: its test site would have taken {about(aquarius.leftAlone.minimum)} EURC for {about(aquarius.withHalley.paid)} XLM.
            Halley asked for {about(aquarius.withHalley.minimum)}, and{' '}
            <Tx href={explorer.testnet(aquarius.withHalley.tx)}>Stellar cancelled it</Tx>.
          </p>
        </section>
        <section className="sheet" id="install">
          <h2>{isHere ? 'It is on in this browser' : 'Get it in a minute'}</h2>
          <p>For Chrome, Edge and Brave on a computer. It is not in their stores yet, so you load it yourself.</p>
          <div className="go">
            <a className="b" href="/halley-addon.zip" download>
              Download the add-on
            </a>
          </div>
          <ol className="steps">
            {STEPS.map(([what, how]) => (
              <li key={what}>
                <h3>{what}</h3>
                <p>{how}</p>
              </li>
            ))}
          </ol>
        </section>
        <section className="sheet">
          <h2>What it does, and what it never does</h2>
          <ul className="rows">
            <li>
              <div>
                <h3>It looks at swaps</h3>
                <p>
                  Between USDC, EURC and XLM, at Soroswap and Aquarius, with Varial (once called Freighter) or LOBSTR. On other exchanges it
                  does not run.
                </p>
              </div>
            </li>
            <li>
              <div>
                <h3>It holds no key</h3>
                <p>Your wallet still shows you the payment, and you still sign it.</p>
              </div>
            </li>
            <li>
              <div>
                <h3>It tells nobody</h3>
                <p>It only fetches our price, while an exchange is open. Your payment and your account stay in your browser.</p>
              </div>
            </li>
            <li>
              <div>
                <h3>It never gets in the way</h3>
                <p>No price? Then your wallet gets what the site asked for, and Halley says so. You can switch it off with one press.</p>
              </div>
            </li>
          </ul>
          <div className="go">
            <Tx href="https://github.com/darkfallX/halley/tree/main/apps/addon">Read its code</Tx>
            <Link className="b two" to="/fix">
              Fix a payment by hand
            </Link>
          </div>
        </section>
      </div>
    </main>
  )
}
