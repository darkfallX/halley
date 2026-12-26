/** The front page's own words. The build writes them into the page, and a test compares every number here with its proof. */
export const PITCH = 'One dollar, in permanent orbit around Stellar.'
export const PROMISE = 'If it stops, you know exactly where.'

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
    number: '$0.0099',
    means: 'is what a dollar would have come home as, for 79 seconds in February. This is a replay.',
    say: 'Play it back',
    to: '/incidents',
  },
  {
    number: '1 cut short',
    means: 'by an update of our own. Its dollar is still in our account on Arc. We count that too.',
    say: 'See it there',
    to: 'https://testnet.arcscan.app/tx/0x10cfa20a243cba0cd97900cdd5789445990ac19deecf7cf75ad9ddb477c90a6c',
  },
]
