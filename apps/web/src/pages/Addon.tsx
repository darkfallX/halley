import kept from '../../../../evidence/swaps/addon.json'
import { Link } from 'react-router'
import { explorer } from '../lib/format.ts'
import { Download, STEPS } from '../parts/Get.tsx'
import { Practice } from '../parts/Practice.tsx'
import { Tx } from '../parts/States.tsx'
import { about } from '../parts/Week.tsx'

const { without, withHalley, worth, aquarius } = kept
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
        <p className="big">The add-on raises your minimum to the real price before you sign. Try it here.</p>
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
            We pressed Swap twice on its test site, with test money. {about(without.paid)} dollars were worth about {about(worth)} XLM
            there.
          </p>
          <dl className="facts">
            <div>
              <dt>Without Halley</dt>
              <dd>
                {about(without.got)} XLM
                <small>
                  was all that came. <Tx href={explorer.testnet(without.tx)}>See it on Stellar</Tx>
                </small>
              </dd>
            </div>
            <div>
              <dt>With Halley</dt>
              <dd>
                Cancelled
                <small>
                  Halley asked for {about(withHalley.minimum)}. The dollars stayed.{' '}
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
            <figcaption>The site says that something went wrong. Halley says why.</figcaption>
          </figure>
          <p>
            On Aquarius's test site too: it accepted {about(aquarius.leftAlone.minimum)} EURC, Halley asked for{' '}
            {about(aquarius.withHalley.minimum)}, and <Tx href={explorer.testnet(aquarius.withHalley.tx)}>Stellar cancelled it</Tx>.
          </p>
        </section>
        <section className="sheet" id="install">
          <h2>{isHere ? 'It is on in this browser' : 'Get it in a minute'}</h2>
          <p>For Chrome, Edge and Brave on a computer. You load it yourself. It is not in their stores yet.</p>
          <div className="go">
            <Download />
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
                <p>Between USDC, EURC and XLM, at Soroswap and Aquarius, with Varial or LOBSTR. Nowhere else.</p>
              </div>
            </li>
            <li>
              <div>
                <h3>It holds no key</h3>
                <p>You still see the payment in your wallet, and you still sign it.</p>
              </div>
            </li>
            <li>
              <div>
                <h3>Its price has names</h3>
                <p>It compares six sources, Chainlink and Kraken among them, with Stellar's own exchange.</p>
              </div>
            </li>
            <li>
              <div>
                <h3>It tells nobody</h3>
                <p>Your payment and your account stay in your browser.</p>
              </div>
            </li>
            <li>
              <div>
                <h3>It never gets in the way</h3>
                <p>No fresh price? Then it changes nothing, and says so.</p>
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
