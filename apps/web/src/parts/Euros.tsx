import chosen from '../../../../datasets/dollars-to-euros.json'
import again from '../../../../evidence/swaps/dollars-to-euros.json'
import { explorer } from '../lib/format.ts'
import { Tx } from './States.tsx'
import { about } from './Week.tsx'

const fair = again.swaps.filter(s => !s.lost)
const mine = again.swaps.find(s => s.lost)!
const real = chosen.swaps.find(s => s.tx === mine.real)!

/** From dollars to euros, the way a company pays people there. One loss, and our price was on Stellar before it. */
export const Euros = () => (
  <section className="sheet" id="euros">
    <h2>Our price came 12 seconds before the loss</h2>
    <p>
      On 30 December somebody swapped {about(real.paid)} digital dollars at Soroswap, and got {about(real.got)} euros. That was $5.88 too
      little. Halley's price was on Stellar's test network before it, and asks for at least {Number(mine.now.least).toFixed(2)}.
    </p>
    <div className="go">
      <Tx href={explorer.testnet(real.written!.tx)}>Our price, 06:30:02</Tx>
      <Tx href={explorer.mainnet(real.tx)}>The swap, 06:30:14</Tx>
      <Tx href={explorer.testnet(mine.now.tx)}>Run again, cancelled</Tx>
    </div>
    <p>
      That week had 15 such swaps from dollars to euros. We could rebuild {again.swaps.length}. The other {fair.length} of those were fair,
      and all {fair.filter(s => s.now.ended === 'paid').length} went through with Halley.
    </p>
  </section>
)
