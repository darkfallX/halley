import type { Round as Data, Rounds } from '@orbit/sdk'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { useNow } from '../lib/api.ts'
import { ago, explorer, howLong } from '../lib/format.ts'
import {
  BREAKS,
  type Choice,
  GOOD,
  type Mine,
  breakIt,
  cheats,
  deed,
  headline,
  holds,
  myChoice,
  ringOf,
  useRound,
  verdict,
} from '../lib/play.ts'
import { EXAMPLE } from '../words.ts'
import { Ring } from '../parts/Ring.tsx'
import { Start } from '../parts/Start.tsx'
import { NotHere, Trouble, Tx, Waiting } from '../parts/States.tsx'

const USUAL = 1_000

export default function Round() {
  const { id } = useParams()
  return <One key={id} id={id!} />
}

function One({ id }: { id: string }) {
  const load = useRound(id)
  const r = load.data
  const [mine, setMine] = useState<Mine | null>(() => myChoice(id))
  const [lit, setLit] = useState<number | null>(null)
  const choosing = !!r && r.state !== 'over' && !r.answer && !mine && !r.changedAt && holds(id)
  // Between the change and the moment we see it on Stellar, the dollar is flying all the same.
  const ring = !r
    ? { at: 0, broken: null }
    : mine && !r.answer && !r.refusedAt && r.state !== 'over'
      ? { at: 'round' as const, broken: null }
      : ringOf(r)
  // Each part of the round is as tall as its own words, so somebody at the top stays at the top. Whoever reads further down is left alone.
  const part = r?.answer ? 'answer' : r?.refusedAt ? 'refused' : mine ? 'done' : choosing ? 'choosing' : 'waiting'
  useEffect(() => {
    if (scrollY < innerHeight / 2) scrollTo({ top: 0, behavior: 'instant' })
  }, [part])
  return (
    <main className="page">
      <section className="top">
        <Ring {...ring} lit={choosing ? lit : null}>
          {load.error ? (
            <NotHere of={load} what="round">
              <Link className="b" to="/break">
                Break something
              </Link>
            </NotHere>
          ) : !r ? (
            <>
              <h1>One moment.</h1>
              <Waiting>Looking for this round</Waiting>
            </>
          ) : r.answer || r.state === 'over' ? (
            <Outcome r={r} mine={mine} />
          ) : mine || r.changedAt ? (
            <Looking r={r} mine={mine} />
          ) : holds(id) ? (
            <Choose r={r} onDone={setMine} onLook={setLit} />
          ) : (
            <>
              <h1>Someone else holds this copy.</h1>
              <p>The answer will appear here once they have broken something.</p>
            </>
          )}
        </Ring>
        {r && <Below r={r} mine={mine} />}
      </section>
      {r && (r.looks || r.payment) && (
        <div className="sheets">
          {r.payment && <Money r={r} />}
          {r.looks && <Checks r={r} />}
          {r.told && <Proof r={r} mine={mine} />}
        </div>
      )}
    </main>
  )
}

const POOL = { A: 'Pool A', C: 'Pool C' }

function Choose({ r, onDone, onLook }: { r: Data; onDone: (mine: Mine) => void; onLook: (part: number | null) => void }) {
  const [part, setPart] = useState<number | null>(null)
  const [cheat, setCheat] = useState<{ card: string; by: number } | null>(null)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [error, setError] = useState<string | null>(null)
  const yours = !!r.cards
  const look = (nth: number | null) => onLook(nth !== null && nth < 5 ? nth : null)
  // A tap before the copy is open is remembered, and counts the moment it is.
  useEffect(() => {
    if (!choice || !yours) return
    breakIt(r, choice).then(onDone, (error: Error) => {
      setChoice(null)
      setError(error.message)
    })
  }, [choice, yours])
  const go = (card: string, by: number | null = null) => {
    setError(null)
    setChoice({ card, cheat: by })
  }
  const pick = (nth: number) => {
    const { ways } = BREAKS[nth]!
    if (ways.length === 1) return go(ways[0]![0])
    setPart(nth)
    look(nth)
  }
  const back = () => {
    if (cheat) return setCheat(null)
    setPart(null)
    look(null)
  }
  if (choice)
    return (
      <div role="status">
        <h1>{yours ? 'On its way to Stellar.' : 'The moment it is yours.'}</h1>
        <p>{yours ? 'Straight from this browser. We hear nothing about it.' : 'Your copy is still opening.'}</p>
      </div>
    )
  const tiny = !!cheat && cheat.by <= 50
  return (
    <>
      <h1>{part === null ? 'Break what?' : `${BREAKS[part]!.part}.`}</h1>
      {cheat ? (
        <>
          <label className="size">
            Pays <b>{(cheat.by / 100).toFixed(cheat.by < 100 ? 1 : 0)}%</b> less than it says
            <input
              className="slide"
              type="range"
              min={0}
              max={50}
              value={tiny ? 0 : cheat.by / 100}
              aria-valuetext={`${cheat.by / 100} percent`}
              onChange={e => setCheat({ ...cheat, by: Number(e.target.value) * 100 || 30 })}
            />
            {tiny && <small>Too small for Halley. It will miss this one.</small>}
          </label>
          <button className="b" onClick={() => go(cheat.card, cheat.by)}>
            Break it
          </button>
        </>
      ) : (
        <div className="picks">
          {part === null
            ? BREAKS.map(({ part }, nth) => (
                <button key={part} onClick={() => pick(nth)} onPointerEnter={() => look(nth)} onPointerLeave={() => look(null)}>
                  {part}
                </button>
              ))
            : BREAKS[part]!.ways.map(([card, name]) => (
                <button key={card} onClick={() => (cheats(card) ? setCheat({ card, by: USUAL }) : go(card))}>
                  {name}
                </button>
              ))}
        </div>
      )}
      {part !== null && (
        <button className="back" onClick={back}>
          Back
        </button>
      )}
      {error && <Trouble>{error}</Trouble>}
    </>
  )
}

/** Between the change and the answer. Nobody has told Halley anything. */
function Looking({ r, mine }: { r: Data; mine: Mine | null }) {
  const now = useNow(true, 1_000)
  const since = r.changedAt ? Math.max(0, now - Date.parse(r.changedAt)) / 1_000 : 0
  // One good lap is not proof enough, so it flies more of them before it says that nothing is wrong.
  const calm = since > 40 && !r.refusedAt
  return (
    <>
      <div role="status">
        <h1>{r.refusedAt ? 'It did not come home.' : 'Halley is looking.'}</h1>
        <p>
          {r.refusedAt
            ? 'Finding out where, and why.'
            : calm
              ? 'Nothing found yet. It goes round again to be sure.'
              : mine
                ? 'Your browser sent the change straight to Stellar.'
                : 'Somebody changed one thing.'}
        </p>
      </div>
      {!r.refusedAt && (
        <p className="hint" aria-hidden="true">
          {howLong(since)}
        </p>
      )}
    </>
  )
}

function Outcome({ r, mine }: { r: Data; mine: Mine | null }) {
  const { title, fact } = verdict(r, mine)
  const said = r.answer?.answer.says
  const [first, why] = title === said ? headline(said) : [title, fact]
  return (
    <>
      <div role="status">
        <h1 className="longer">{first}</h1>
        {r.id === EXAMPLE ? <p>The test dollar stopped here.</p> : why && <p>{why}</p>}
      </div>
      {r.state === 'over' && <Start>Try your own test</Start>}
    </>
  )
}

/** What belongs to the ring but would crowd it. */
function Below({ r, mine }: { r: Data; mine: Mine | null }) {
  if (r.answer || r.state === 'over') {
    const { title, fact, more } = verdict(r, mine)
    const said = title === r.answer?.answer.says
    return (
      <div className="under">
        {r.id === EXAMPLE && <p className="hint">Recorded on Stellar testnet, 27 December 2026</p>}
        {r.id === EXAMPLE && r.payment?.direct?.got && r.payment.guarded?.got === null ? (
          <p className="fact">
            For 100 test euros, the pool quoted {two(r.payment.arrives)} test dollars. Only {two(r.payment.direct.got)} arrived. The guard
            let the payer keep all 100 test euros.
          </p>
        ) : (
          said && fact && <p className="fact">{fact}</p>
        )}
        {more && <p>{more}</p>}
        {r.state !== 'over' && (
          <Waiting>{r.told ? 'Looking at what the money did' : 'Writing the answer on Stellar, so that we cannot change it'}</Waiting>
        )}
        {(r.looks || r.payment) && r.state === 'over' && (
          <a className="tx" href="#money">
            Compare the two payments
          </a>
        )}
      </div>
    )
  }
  if (mine) return <p className="under fact">You {deed(mine.card, mine.cheat)}.</p>
  if (r.changedAt || !holds(r.id)) return null
  return (
    <p className="under hint">
      {r.cards
        ? 'This private copy is yours now, not ours. Tell nobody what you break.'
        : 'Your private copy is opening. Choose meanwhile.'}
    </p>
  )
}

/** Money always has two decimals. */
const two = (atoms: string | bigint) => {
  const cents = BigInt(atoms) / 100_000n
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}
/** Two payments of 100 that were checked and signed before the change, and a contract that asks us first. */
function Money({ r }: { r: Data }) {
  const p = r.payment!
  // The three amounts on the page have to add up, so we subtract what is shown.
  const cents = (atoms: string) => BigInt(atoms) / 100_000n
  const lost = p.direct?.got ? (cents(p.arrives) - cents(p.direct.got)) * 100_000n : 0n
  const small = p.direct?.got != null && BigInt(p.direct.got) * 200n >= BigInt(p.arrives) * 199n
  const [input, output] = p.leg === 'A' ? ['test dollars', 'test euros'] : ['test euros', 'test dollars']
  return (
    <section className="sheet" id="money">
      <h2>Same 100 {input}. Same minimum.</h2>
      <p>
        Before the test, {POOL[p.leg]} quoted {two(p.arrives)} {output}. The payer signed two orders, each allowing up to 0.5% less. We sent
        both after the change.
      </p>
      <div className="three">
        <div className="careless">
          <h3>Straight to the pool</h3>
          <p>
            {!p.direct
              ? 'It was never picked up.'
              : p.direct.got === null
                ? 'Stellar undid it. Ordinary protection was enough here.'
                : small
                  ? `${two(p.direct.got)} ${output} arrived, within the limit.`
                  : `${two(p.direct.got)} ${output} arrived. That’s ${two(lost)} less than quoted.`}
          </p>
          {p.direct && <Tx href={explorer.testnet(p.direct.hash)}>See it on Stellar</Tx>}
        </div>
        <div className="halley">
          <h3>Through Halley's guard</h3>
          <p>
            {!p.guarded
              ? 'It was never picked up.'
              : p.guarded.got === null
                ? p.direct?.got && small
                  ? 'The guard stopped it. The direct payment was within the limit this time.'
                  : `Stellar undid the swap. The payer kept all 100 ${input}.`
                : `${two(p.guarded.got)} ${output} arrived.`}
          </p>
          {p.guarded && <Tx href={explorer.testnet(p.guarded.hash)}>See it on Stellar</Tx>}
        </div>
        {r.treasury && (
          <div className="halley">
            <h3>A treasury that asks first</h3>
            <p>
              {r.treasury.traded
                ? 'It traded.'
                : 'It traded before the change. Now it reads that the dollar is not home, and keeps its money.'}
            </p>
            <Tx href={explorer.testnet(r.treasury.hash)}>See it on Stellar</Tx>
          </div>
        )}
      </div>
      {r.played?.card && cheats(r.played.card) && (
        <p>
          This test pool checks the minimum against its quote, then sends less. The guard checks the actual balances before the swap can
          finish. A standard Stellar path payment already enforces its own minimum.
        </p>
      )}
    </section>
  )
}

const ASKED: Record<string, string> = {
  up: 'Is everything up?',
  prices: 'Are the prices right?',
  offers: 'Do the pools offer a fair price?',
  'dry-run': 'Would a trade go through?',
  counted: 'Would all the coins arrive?',
}
function Checks({ r }: { r: Data }) {
  const saw = r.looks!.filter(l => l.alarm).length
  return (
    <section className="sheet">
      <h2>What five ordinary checks said</h2>
      <p>
        We asked them right after the change. {saw ? `${saw} of 5 noticed something.` : 'None of them noticed anything.'} A simulation can
        spot a short payment before signing. The guard checks again during the trade.
      </p>
      <ul className="rows checks">
        {r.looks!.map(l => (
          <li key={l.id}>
            <h3>{ASKED[l.id]}</h3>
            <p className={l.alarm ? 'mark no' : 'mark yes'}>{l.says}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Proof({ r, mine }: { r: Data; mine: Mine | null }) {
  const played = r.played?.hash ?? mine?.hash
  const trip = r.answer?.answer.trip
  const steps: [string, string | undefined, ReactNode][] = [
    [
      'Our own key lost its power over this copy',
      r.handOver?.hash,
      'Stellar lists who may change it: one key held by the person running the test.',
    ],
    ['The change', played, 'Submitted directly to Stellar.'],
    ['Our dollar was refused', trip?.hash, 'Check the failed trade here.'],
    ["Halley's answer", r.told!.hash, 'The transaction contains a fingerprint of the answer.'],
  ]
  return (
    <section className="sheet">
      <h2>What can you verify?</h2>
      <p>
        Stellar shows when each transaction landed. The change is public once it lands. The ledger can’t tell you when a server first read
        it.
      </p>
      <ol className="rows">
        {steps
          .filter(([, hash]) => hash)
          .map(([what, hash, more]) => (
            <li key={what}>
              <div>
                <h3>{what}</h3>
                <p>{more}</p>
              </div>
              <Tx href={explorer.testnet(hash!)}>See it on Stellar</Tx>
            </li>
          ))}
      </ol>
      <p>Run a fresh test from your terminal with Node 22 or later.</p>
      <pre className="scrolls" tabIndex={0}>
        <code>{`curl -O ${location.origin}/exam.mjs\nnode exam.mjs`}</code>
      </pre>
    </section>
  )
}

const RIGHT = ['found', 'left alone'] as const
const WRONG = ['missed', 'wrong', 'false alarm', 'unsure', 'no answer'] as const
const sum = (marks: Record<string, number | undefined>, names: readonly string[]) => names.reduce((n, name) => n + (marks[name] ?? 0), 0)
/** How every round ended. A miss is as easy to see as a find. */
export function Score({ rounds }: { rounds: Rounds }) {
  const now = useNow(true, 10_000)
  const here = useRef<HTMLElement>(null)
  const { hash } = useLocation()
  // The page was still empty when the browser looked for this place.
  useEffect(() => {
    if (hash === '#score') here.current?.scrollIntoView()
  }, [hash])
  const lines: [string, Rounds['visitors']][] = [
    ['Unmarked rounds', rounds.visitors],
    ['Our own tests', rounds.ours],
  ]
  return (
    <section className="sheet" id="score" ref={here}>
      <h2>Has anyone fooled it?</h2>
      <dl className="facts">
        {lines.map(([who, { marks, seconds }]) => (
          <div key={who}>
            <dt>{who}</dt>
            <dd>
              {sum(marks, RIGHT)} right, {sum(marks, WRONG)} wrong
              {seconds && <small>Half of the answers came within {howLong(seconds.middle)}</small>}
            </dd>
          </div>
        ))}
      </dl>
      <p>We mark our own tests separately. Unmarked rounds can include our earlier tests. These counts are rounds, not people.</p>
      {rounds.latest.length ? (
        <ul className="rows">
          {rounds.latest.slice(0, 8).map(l => (
            <li key={l.id}>
              <div>
                <h3>{l.played?.card ? `Somebody ${deed(l.played.card, l.played.short)}` : 'Nothing we could read'}</h3>
                <p>{l.says ? `Halley: "${l.says}"` : 'Halley gave no answer.'}</p>
                <small>
                  {l.ours ? 'Our own test, ' : ''}
                  {ago(l.takenAt, now)}
                </small>
              </div>
              <span className={l.mark && GOOD.includes(l.mark) ? 'mark yes' : 'mark no'}>{l.mark}</span>
              <Link className="b two small" to={`/round/${l.id}`}>
                See it
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>Nobody has tried yet on this copy of Halley.</p>
      )}
    </section>
  )
}
