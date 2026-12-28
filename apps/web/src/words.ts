/** The front page's own words. The build writes them into the page, and a test compares every number here with its proof. */
export const PITCH = 'One dollar, in permanent orbit around Stellar.'
export const PROMISE = 'If it stops, you know exactly where.'
/** What that means, for somebody who has never heard of any of this. */
export const PLAINLY = 'Paying out euros? Check a live quote.'

/** The front page's story. `at` is where the dollar is on the ring by then, `broken` the part that stopped it, `inside` what the ring says. */
export const STORY: { at: number; broken: number | null; title: string; inside: string }[] = [
  { at: 2.5, broken: null, title: 'A test dollar goes round every five minutes.', inside: 'On its way' },
  { at: 3, broken: 3, title: 'You make Pool C pay 25% less than it says.', inside: 'Pool C' },
  { at: 3, broken: 3, title: 'The dollar stops there. Halley names the pool.', inside: '25% short' },
  { at: 5, broken: null, title: 'Our guard cancels the payment.', inside: 'Money kept' },
]

/** A completed test that opens without starting another round. */
export const EXAMPLE = '7c3646d2-5147-44c5-a341-89d16b0f069e'
/** The recorded Full Orbit has its signed files in `evidence/orbits`. */
export const ORBIT = '84cb8513-02fb-4ffa-9d6f-6151034ec746'

/** Each number stands alone, so each says what it is and where to look. */
export const PROOF: { number: string; means: string; say: string; to: string }[] = [
  {
    number: '288 of 288',
    means: 'test dollars came home in 24 hours, from 25 December.',
    say: 'Watch the next one',
    to: '/fly',
  },
  {
    number: '56 of 65',
    means: 'secret trials right, none wrong. Nine never finished.',
    say: 'See the latest rounds',
    to: '/break#score',
  },
  {
    number: '$0.0099',
    means: 'is all a dollar would have brought home, for 79 seconds in February. A replay.',
    say: 'Play it back',
    to: '/incidents',
  },
  {
    number: '1,588 of 1,590',
    means: 'planted mistakes caught by our own tests.',
    say: 'See how it is built',
    to: '/build',
  },
]
