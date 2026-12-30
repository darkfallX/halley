/** The front page's own words. The build writes them into the page, and a test compares every number here with its proof. */
export const HEADLINE = 'Get a fair price, or keep your money.'
export const LEAD = 'Halley checks the price before you swap on Stellar. If too little would arrive, the swap is cancelled.'
export const PITCH = 'One dollar, in permanent orbit around Stellar.'
export const PROMISE = 'If it stops, you know exactly where.'

/** A completed test that opens without starting another round. */
export const EXAMPLE = '7c3646d2-5147-44c5-a341-89d16b0f069e'
/** The real loss, played again on the test network with Soroswap's own code. Its signed files are in `evidence/experiments/real-swap`. */
export const AGAIN = 'ad416415-8445-4073-bc17-96698573582a'
/** The recorded Full Orbit has its signed files in `evidence/orbits`. */
export const ORBIT = '84cb8513-02fb-4ffa-9d6f-6151034ec746'

/**
 * Seven of the real swaps that we ran again, as the cards of a hand. Other people made them at Soroswap. `lost` is in dollars, and
 * `stopped` says whether Stellar cancelled it with Halley's minimum in it. The first one lies in front.
 */
export const CARDS = [
  { tx: '63f6a405', day: '24 Dec', paid: '383.81 EURC', got: '388.35 USDC', lost: '21.28', stopped: true },
  { tx: '0efabdb6', day: '30 Dec', paid: '196.64 USDC', got: '180.04 EURC', lost: '5.88', stopped: true },
  { tx: '6a8ed204', day: '24 Dec', paid: '130.77 EURC', got: '136.14 USDC', lost: '3.15', stopped: true },
  { tx: '97e67c5b', day: '25 Dec', paid: '111.78 EURC', got: '116.85 USDC', lost: '2.42', stopped: true },
  { tx: '824feeea', day: '25 Dec', paid: '1,000.00 XLM', got: '111.78 EURC', lost: '0.76', stopped: false },
  { tx: '9e9c0734', day: '27 Dec', paid: '75.31 EURC', got: '79.08 USDC', lost: '1.28', stopped: true },
  { tx: 'fb6c9fac', day: '24 Dec', paid: '109.72 EURC', got: '115.04 USDC', lost: '2.38', stopped: true },
]

/** What the proof says. Each number has a place where a visitor can look at it. */
export const THIRTY = { stopped: 12, missed: 3, fair: 15, saved: '$39.51', of: '$40.94' }
export const PROOF = {
  thirty: `Same amounts, same exchange code, test money. Halley saved ${THIRTY.saved} of the ${THIRTY.of} people lost in one week.`,
  before:
    'On 30 December our price was on Stellar 12 seconds before somebody lost $5.88, from dollars to euros. By that price, Halley says no.',
  day: 'In 24 hours, 288 of 288 came home.',
  exam: 'In 65 sealed trials it got 56 right and none wrong. Nine never finished.',
  february: 'A replay. For 79 seconds, a dollar would have come home as $0.0099.',
}
