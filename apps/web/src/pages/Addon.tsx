import kept from '../../../../evidence/swaps/addon.json'
import { Link } from 'react-router'
import { explorer } from '../lib/format.ts'
import { Download, STEPS } from '../parts/Get.tsx'
import { Practice } from '../parts/Practice.tsx'
import { Tx } from '../parts/States.tsx'
import { about } from '../parts/Week.tsx'

const { without, withHalley, worth, aquarius } = kept
/** The press in the picture, a day after the ones in `kept`. */
const AGAIN = 'f01c59669fb39549cd17e0a8058c67f383714b9ed4b99e8abc13a866e3a411bb'
const FACTS = [
  ['Your key', 'Never. You still sign in your wallet.'],
  ['Your payment', 'It stays in your browser.'],
  ['No fresh price', 'Your swap waits. You cancel it, or go on without Halley.'],
]
const WORKS = [
  ['Exchanges', 'Soroswap and Aquarius'],
  ['Coins', 'USDC, EURC and XLM'],
  ['Wallets', 'Varial and LOBSTR'],
  ['The price', "Six sources, Chainlink and Kraken among them, and Stellar's own exchange"],
]
const Facts = ({ of }: { of: string[][] }) => (
  <dl className="calls">
    {of.map(([what, how]) => (
      <div key={what}>
        <dt>{what}</dt>
        <dd>{how}</dd>
      </div>
    ))}
  </dl>
)
/** The add-on: try it here, see what it did on a real site, and get it. */
export default function Addon() {
  const isHere = document.documentElement.dataset.halley === 'on'
  return (
    <main className="page">
      <section className="pay">
        <h1>See the difference</h1>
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
            Its test site, with test money. {about(without.paid)} dollars were worth about {about(worth)} XLM.
          </p>
          <dl className="facts">
            <div>
              <dt>Without Halley</dt>
              <dd>
                {about(without.got)} XLM
                <small>
                  arrived. <Tx href={explorer.testnet(without.tx)}>See it on Stellar</Tx>
                </small>
              </dd>
            </div>
            <div>
              <dt>With Halley</dt>
              <dd>
                Cancelled
                <small>
                  The dollars stayed. <Tx href={explorer.testnet(withHalley.tx)}>See it on Stellar</Tx>
                </small>
              </dd>
            </div>
          </dl>
          <figure className="shot wide">
            <img
              src="/addon.webp"
              width="1400"
              height="1190"
              loading="lazy"
              alt="Soroswap's test site says that something went wrong. Beside it, Halley says why: 93.18 XLM, or nothing. Below, what Stellar recorded: cancelled, and the 10 dollars stayed."
            />
            <figcaption>
              Pressed again on 30 December. <Tx href={explorer.testnet(AGAIN)}>Cancelled again</Tx>
            </figcaption>
          </figure>
          <details>
            <summary>On Aquarius too</summary>
            <p>
              Aquarius's test site accepted {about(aquarius.leftAlone.minimum)} EURC. Halley asked for {about(aquarius.withHalley.minimum)},
              and <Tx href={explorer.testnet(aquarius.withHalley.tx)}>Stellar cancelled it</Tx>.
            </p>
          </details>
        </section>
        <section className="sheet" id="install">
          <h2>{isHere ? 'It is on in this browser' : 'Install it'}</h2>
          <p>Chrome, Edge and Brave, on a computer. Not in their stores yet.</p>
          <div className="go">
            <Download />
          </div>
          <ol className="steps">
            {STEPS.map(([what, how]) => (
              <li key={what}>
                <h3>{what}</h3>
                {how && <p>{how}</p>}
              </li>
            ))}
          </ol>
        </section>
        <section className="sheet">
          <h2>What it touches</h2>
          <Facts of={FACTS} />
          <details>
            <summary>What it works with</summary>
            <Facts of={WORKS} />
          </details>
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
