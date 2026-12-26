/** The recorded Full Orbit that the front page tells. Its signed files are in `evidence/orbits`, and a test compares every number here with them. */
export const ORBIT_ID = '84cb8513-02fb-4ffa-9d6f-6151034ec746'

type Link = { say: string; to: string; quiet?: boolean }
export type Scene = {
  id: string
  /** The name of the ring in the sky. */
  ring?: string[]
  /** Says what kind of thing this is, where somebody could take it for live. */
  note?: string
  /** One very large number. */
  big?: string
  title: string
  text: string[]
  fact?: string
  code?: string
  links?: Link[]
}

const RECORDED = 'One real trip, on 24 December'
export const STORY: Scene[] = [
  {
    id: 'top',
    title: 'One dollar, in permanent orbit around Stellar.',
    text: ['If it stops, you know exactly where. Before you send your own.'],
    links: [
      { say: 'Break it in secret', to: '/break' },
      { say: 'Follow it', to: '#exchange', quiet: true },
    ],
  },
  {
    id: 'exchange',
    ring: ["Stellar's exchange"],
    note: RECORDED,
    title: 'First, it becomes another coin.',
    text: ["Stellar's own exchange swaps the dollar, then swaps it back."],
    fact: '1 went in. 1 flew on.',
  },
  {
    id: 'soroswap',
    ring: ['Soroswap'],
    note: RECORDED,
    title: 'Then a guard checks the price.',
    text: ['One price was bad, so our guard refused it and wrote that on Stellar. The dollar took the better way.'],
    fact: '1 went in. 1 flew on.',
  },
  {
    id: 'blend',
    ring: ['Blend'],
    note: RECORDED,
    title: 'It gets lent out.',
    text: ['Blend lends the money, then pays it back when asked.'],
    fact: '1 went in. 1 flew on.',
  },
  {
    id: 'arc',
    ring: ['Arc'],
    note: RECORDED,
    title: 'It leaves Stellar altogether.',
    text: ["Circle's bridge carries it to another network, Arc, and brings it home. The delivery fee is the only thing missing."],
    fact: '1 went in. 0.924185 came home.',
  },
  {
    id: 'home',
    ring: ['Home'],
    note: RECORDED,
    title: 'Home, in four minutes.',
    text: [
      'Eight more trials ran beside it, and all of them finished. Then we looked up 233 things on public records. All 233 agreed.',
      'Another leaves by itself every hour.',
    ],
    links: [
      { say: 'Send your own', to: '/fly' },
      { say: 'See the receipt', to: `/receipt/${ORBIT_ID}`, quiet: true },
    ],
  },
  {
    id: 'break',
    ring: ['Pool A', 'Pool C'],
    title: 'Now break it.',
    text: [
      'Take a private copy of a loop like this one. Break one thing in it, and tell nobody, not even us. Halley has to say where and why.',
    ],
    links: [
      { say: 'Break it in secret', to: '/break' },
      { say: 'The score', to: '/break#score', quiet: true },
    ],
  },
  {
    id: 'february',
    big: '$0.0099',
    title: 'What a dollar would have come home as, in February.',
    text: [
      "For 79 seconds, a nearly empty market set a false price. We played it back from Stellar's own records. Halley's rules say stop.",
      'Halley did not exist then. This is a replay.',
    ],
    links: [{ say: 'Play it back', to: '/incidents', quiet: true }],
  },
  {
    id: 'build',
    title: 'Let your app ask first.',
    text: ['Is the dollar home? One question to Stellar answers it. When it was stuck, our own treasury stopped trading by itself.'],
    code: 'registry.latest("OUT").health\n// 1 is home, 2 is stuck',
    links: [
      { say: 'Start building', to: '/build' },
      { say: 'How much can go?', to: '/size', quiet: true },
    ],
  },
]
