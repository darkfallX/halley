import chosen from '../../../../datasets/dollars-to-euros.json'
import again from '../../../../evidence/swaps/dollars-to-euros.json'
import { explorer } from '../lib/format.ts'
import { Tx } from './States.tsx'
import { about } from './Week.tsx'

const fair = again.swaps.filter(s => !s.lost)
const mine = again.swaps.find(s => s.lost)!
const real = chosen.swaps.find(s => s.tx === mine.real)!

/** The way a company pays people in euros. One loss, and our price was on Stellar before it. */
export const Euros = () => (
  <section className="sheet" id="euros">
    <h2>From dollars to euros</h2>
    <p>
      This is how a company with digital dollars pays somebody in euros. There were 15 such swaps at Soroswap from 23 to 30 December.
      We ran the {again.swaps.length} that we could rebuild exactly again. The other four were fair.
    </p>
    <dl className="facts">
      <div>
        <dt>Had lost money</dt>
        <dd>
          1 of 1
          <small>
            cancelled by Stellar. {about(real.paid)} dollars had brought {about(real.got)} euros, $5.88 too little.{' '}
            <Tx href={explorer.mainnet(real.tx)}>The real one</Tx>, and <Tx href={explorer.testnet(mine.now.tx)}>run again</Tx>
          </small>
        </dd>
      </div>
      <div>
        <dt>Had been fair</dt>
        <dd>
          {fair.filter(s => s.now.ended === 'paid').length} of {fair.length}
          <small>went through, and paid the same to the last digit.</small>
        </dd>
      </div>
    </dl>
    <p>
      <b>Our price was there first.</b> Halley wrote it on Stellar's test network 12 seconds before that loss, and it asks for at least{' '}
      {Number(mine.now.least).toFixed(2)} euros. <Tx href={explorer.testnet(real.written!.tx)}>See the price</Tx>
    </p>
  </section>
)
