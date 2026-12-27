/** The front page's own words. The build writes them into the page, and a test compares every number here with its proof. */
export const PITCH = 'One dollar, in permanent orbit around Stellar.'
export const PROMISE = 'Can Halley spot a short payment on testnet?'
/** What that means, for somebody who has never heard of any of this. */
export const PLAINLY = 'Paying out euros? Check a live quote.'

/** The front page's story. `at` is where the dollar is on the ring by then, and `broken` the part that stopped it. */
export const STORY: { at: number; broken: number | null; title: string; text: string }[] = [
  {
    at: 0.5,
    broken: null,
    title: 'They want euros. You hold dollars.',
    text: 'You check the rate and sign. What if the pool changes before your trade goes through?',
  },
  {
    at: 2.5,
    broken: null,
    title: 'Try it with a test dollar.',
    text: 'Every five minutes on Stellar testnet, Pool A turns it into euros. Pool C turns it back.',
  },
  {
    at: 3,
    broken: 3,
    title: 'Make Pool C pay less.',
    text: 'In your copy, the pool still quotes the full amount. You change what it actually pays.',
  },
  {
    at: 3,
    broken: 3,
    title: 'The dollar stops here.',
    text: 'Halley spots the shortfall at Pool C and records its answer on Stellar.',
  },
  {
    at: 5,
    broken: null,
    title: 'The guard checks the balance.',
    text: 'If too little arrives, Stellar undoes the trade. Try it with test money.',
  },
]

/** A completed test that opens without starting another round. */
export const EXAMPLE = '7c3646d2-5147-44c5-a341-89d16b0f069e'
/** The recorded Full Orbit has its signed files in `evidence/orbits`. */
export const ORBIT = '84cb8513-02fb-4ffa-9d6f-6151034ec746'

/** Each number stands alone, so each says what it is and where to look. */
export const PROOF: { number: string; means: string; say: string; to: string }[] = [
  {
    number: '288 of 288',
    means: 'scheduled test dollars came home in 24 hours on December 25 and 26.',
    say: 'Watch the next one',
    to: '/fly',
  },
  {
    number: '56 of 65',
    means: 'trials gave the right answer on December 26. Nine never finished. No wrong answers.',
    say: 'See the latest rounds',
    to: '/break#score',
  },
  {
    number: '$0.0099',
    means: 'is what a dollar would have come home as, for 79 seconds in February. This is a replay.',
    say: 'Play it back',
    to: '/incidents',
  },
  {
    number: '1,588 of 1,590',
    means: 'mistakes that we planted in our own code were caught by our tests.',
    say: 'See how it is built',
    to: '/build',
  },
]
