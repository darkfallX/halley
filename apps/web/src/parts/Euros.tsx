import chosen from '../../../../datasets/dollars-to-euros.json'
import again from '../../../../evidence/swaps/dollars-to-euros.json'
import { explorer } from '../lib/format.ts'
import { Became, Tx } from './States.tsx'
import { about } from './Week.tsx'

const fair = again.swaps.filter(s => !s.lost)
const mine = again.swaps.find(s => s.lost)!
const real = chosen.swaps.find(s => s.tx === mine.real)!

/** From dollars to euros, the way a company pays people there. One loss, and our price was on Stellar before it. */
export const Euros = () => (
  <section className="sheet" id="euros">
    <h2>Our price came 12 seconds before the loss</h2>
    <p>
      Somebody's swap at Soroswap, 30 December: {about(real.paid)} USDC <Became /> {about(real.got)} EURC.
    </p>
    <dl className="facts">
      <div>
        <dt>Lost</dt>
        <dd>$5.88</dd>
      </div>
      <div>
        <dt>Got</dt>
        <dd>{about(real.got)}</dd>
      </div>
      <div>
        <dt>Halley asks for</dt>
        <dd>{Number(mine.now.least).toFixed(2)}</dd>
      </div>
    </dl>
    <div className="go">
      <Tx href={explorer.testnet(real.written!.tx)}>Our price, 06:30:02, test network</Tx>
      <Tx href={explorer.mainnet(real.tx)}>The swap, 06:30:14</Tx>
      <Tx href={explorer.testnet(mine.now.tx)}>Run again, cancelled</Tx>
    </div>
    <p>
      {again.swaps.length} of that week's 15 swaps from dollars to euros could be rebuilt. The other {fair.length} were fair, and all{' '}
      {fair.filter(s => s.now.ended === 'paid').length} went through.
    </p>
  </section>
)
