/** The front page's own words. The build writes them into the page, and a test compares every number here with its proof. */
export const PITCH = 'One dollar, in permanent orbit around Stellar.'
export const PROMISE = 'If it stops, you know exactly where.'
/** What that means, for somebody who has never heard of any of this. */
export const PLAINLY = 'On 24 December, one bad price cost somebody $21.28. See how.'

/** The front page's story. `at` is where the dollar is on the ring by then, `broken` the part that stopped it, `inside` what the ring says. */
export const STORY: { at: number; broken: number | null; title: string; inside: string }[] = [
  { at: 2.5, broken: null, title: 'On 24 December, somebody swapped 383.81 digital euros for dollars.', inside: '€383.81' },
  { at: 3, broken: 3, title: 'The pool was too small. It paid $388.35 for euros worth $409.63.', inside: '$21.28 gone' },
  { at: 3, broken: 3, title: 'They had set a minimum. The bad price met it, so nothing stopped the swap.', inside: 'Minimum met' },
  { at: 5, broken: null, title: 'We ran the same swap again with test money. Halley refused it.', inside: 'Money kept' },
]

/** A completed test that opens without starting another round. */
export const EXAMPLE = '7c3646d2-5147-44c5-a341-89d16b0f069e'
/** The real loss, played again on the test network with Soroswap's own code. Its signed files are in `evidence/experiments/real-swap`. */
export const AGAIN = 'ad416415-8445-4073-bc17-96698573582a'
/** The recorded Full Orbit has its signed files in `evidence/orbits`. */
export const ORBIT = '84cb8513-02fb-4ffa-9d6f-6151034ec746'

/** Each number stands alone, so each says what it is and where to look. */
export const PROOF: { number: string; means: string; say: string; to: string }[] = [
  {
    number: '$388.35',
    means: 'is what the real swap paid. The same swap with test money paid the same, to the last digit.',
    say: 'Watch it again',
    to: `/break/${AGAIN}`,
  },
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
]
