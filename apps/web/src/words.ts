/** The front page's own words. The build writes them into the page, and a test compares every number here with its proof. */
export const PITCH = 'One dollar, in permanent orbit around Stellar.'
export const PROMISE = 'If it stops, you know exactly where.'
/** What that means, for somebody who has never heard of any of this. */
export const PLAINLY = 'A test dollar takes the trip first, so your payment does not have to.'

/** The front page's story. `at` is where the dollar is on the ring by then, and `broken` the part that stopped it. */
export const STORY: { at: number; broken: number | null; title: string; text: string }[] = [
  {
    at: 0.5,
    broken: null,
    title: 'They want euros. You hold dollars.',
    text: 'You run payouts. Each one passes a money changer that is not yours. On Stellar, that is called a pool.',
  },
  {
    at: 2.5,
    broken: null,
    title: 'So a test dollar goes first.',
    text: 'Every five minutes. Pool A turns it into euros, Pool C turns it back, and it has to come home.',
  },
  {
    at: 3,
    broken: 3,
    title: 'Then a pool cheats.',
    text: 'Pool C pays 10% less than it says. Prices look right, and every server is up.',
  },
  {
    at: 3,
    broken: 3,
    title: 'You know exactly where.',
    text: 'Halley names the place, the reason and the missing amount, and writes it on Stellar.',
  },
  { at: 5, broken: null, title: 'Your money stays with you.', text: 'Your app asks Halley before it pays. The answer is go, or wait.' },
]

/** The recorded Full Orbit that we show as an example. Its signed files are in `evidence/orbits`. */
export const ORBIT = '84cb8513-02fb-4ffa-9d6f-6151034ec746'

/** Each number stands alone, so each says what it is and where to look. */
export const PROOF: { number: string; means: string; say: string; to: string }[] = [
  {
    number: '288 of 288',
    means: 'dollars came home in 24 hours. Nobody pressed anything.',
    say: 'Watch the next one',
    to: '/fly',
  },
  {
    number: '56 of 56',
    means: 'answers were right. We announced 65 secret breaks beforehand, and 56 of them ran to the end.',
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
