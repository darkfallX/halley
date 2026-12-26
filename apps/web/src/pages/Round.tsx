import type { Round as Data, Rounds } from '@orbit/sdk'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { plainly, useNow } from '../lib/api.ts'
import { ago, explorer, howLong } from '../lib/format.ts'
import {
  type Choice,
  GOOD,
  KINDS,
  type Kind,
  WHICH,
  type Mine,
  breakIt,
  deed,
  holds,
  myChoice,
  takeCopy,
  useRound,
  verdict,
} from '../lib/play.ts'
import { NotHere, Trouble, Tx, Waiting } from '../parts/States.tsx'
import { useSky } from '../sky/Sky.tsx'

const USUAL = 1_000

/** The five ways to start. The first tap takes a copy, and the rest is chosen while it opens. */
export function Start({ rounds, onAim }: { rounds: Rounds | null; onAim?: (on: boolean) => void }) {
  const go = useNavigate()
  const [state, setState] = useState<{ busy: Kind | null; error: string | null }>({ busy: null, error: null })
  const start = async (kind: Kind) => {
    setState({ busy: kind, error: null })
    try {
      go(`/round/${await takeCopy()}`, { state: { kind } })
    } catch (error) {
      setState({ busy: null, error: error instanceof Error && !('status' in error) ? error.message : plainly(error) })
    }
  }
  return (
    <>
      <div className="go" onPointerEnter={() => onAim?.(true)} onPointerLeave={() => onAim?.(false)}>
        {KINDS.map(([kind, name], i) => (
          <button key={kind} className={i ? 'b two' : 'b'} disabled={state.busy !== null} onClick={() => start(kind)}>
            {state.busy === kind ? 'Taking a copy' : name}
          </button>
        ))}
      </div>
      {state.error ? (
        <Trouble>{state.error}</Trouble>
      ) : (
        <p className="hint">
          {rounds?.readyInSeconds
            ? `Every copy is taken. The next one is ready in about ${rounds.readyInSeconds} seconds.`
            : 'Takes about half a minute. Test money only, and nothing to install.'}
        </p>
      )}
    </>
  )
}

export default function Round() {
  const { id } = useParams()
  return <One key={id} id={id!} />
}

function One({ id }: { id: string }) {
  const load = useRound(id)
  const r = load.data
  const [mine, setMine] = useState<Mine | null>(() => myChoice(id))
  const lead = useRef<HTMLDivElement>(null)
  const trip = r?.answer?.answer.trip
  const stopped = !!r?.refusedAt && !!trip
  const place = r?.answer?.answer.place
  // The dollar stops at the pool that Halley names. For a price or a coin it stops in open sky, and neither ring is blamed.
  const at = place === 'Pool A' ? 0 : place === 'Pool C' ? 1 : 'sky'
  const laps = !!r && r.state !== 'over' && !r.answer
  useSky({ route: 'break', names: [['Pool A', 'Pool C']], laps, stopped, at, words: () => lead.current })
  const choosing = !!r && r.state !== 'over' && !r.answer && !mine && !r.changedAt && holds(id)
  // Each part of the round is as tall as its own words, so somebody at the top stays at the top. Whoever reads further down is left alone.
  const part = r?.answer ? 'answer' : r?.refusedAt ? 'refused' : mine ? 'done' : choosing ? 'choosing' : 'waiting'
  useEffect(() => {
    if (scrollY < innerHeight / 2) scrollTo({ top: 0, behavior: 'instant' })
  }, [part])
  return (
    <main className="page">
      <section className={choosing ? 'lead choosing' : 'lead'}>
        <div ref={lead}>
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
            <Choose r={r} onDone={setMine} />
          ) : (
            <>
              <h1>Someone else holds this copy.</h1>
              <p>We are waiting for them to break something. The answer will appear here.</p>
              <Flying r={r} />
            </>
          )}
        </div>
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
/** Where the dollar is in this copy. */
function Flying({ r }: { r: Data }) {
  return (
    <p className="hint" aria-hidden="true">
      {r.now ? `Lap ${r.now.lap}. The dollar is on its way through ${POOL[r.now.leg]}.` : 'The dollar is about to leave.'}
    </p>
  )
}

function Choose({ r, onDone }: { r: Data; onDone: (mine: Mine) => void }) {
  const first = (useLocation().state as { kind?: Kind } | null)?.kind ?? 'cheat'
  const [kind, setKind] = useState<Kind>(first)
  const [card, setCard] = useState(WHICH[first][0]![0])
  const [cheat, setCheat] = useState(USUAL)
  const [state, setState] = useState<{ going: boolean; error: string | null }>({ going: false, error: null })
  const yours = !!r.cards
  const pick = (next: Kind) => {
    setKind(next)
    setCard(WHICH[next][0]![0])
  }
  // A tap before the copy is open is remembered, and counts the moment it is.
  useEffect(() => {
    if (!state.going || !yours) return
    const choice: Choice = { card, cheat: kind === 'cheat' ? cheat : null }
    breakIt(r, choice).then(onDone, (error: Error) => setState({ going: false, error: error.message }))
  }, [state.going, yours])
  if (state.going)
    return (
      <div role="status">
        <h1>{yours ? 'On its way to Stellar.' : 'The moment it is yours.'}</h1>
        <p>{yours ? 'Straight from this browser. We hear nothing about it.' : 'Your copy is still opening.'}</p>
        <Flying r={r} />
      </div>
    )
  const tiny = kind === 'cheat' && cheat <= 50
  return (
    <>
      <h1 className="longer">{kind === 'nothing' ? 'Break nothing.' : 'Which one?'}</h1>
      <p>{yours ? 'This copy is yours now, not ours.' : 'Your copy is opening. Choose meanwhile.'}</p>
      <fieldset className="pick">
        <legend className="unseen">What to do</legend>
        <div className="switch">
          {KINDS.map(([k, name]) => (
            <button key={k} aria-pressed={k === kind} onClick={() => pick(k)}>
              {name}
            </button>
          ))}
        </div>
        {kind === 'nothing' ? (
          <p>You sign a change that changes nothing. From outside it looks like all the others.</p>
        ) : (
          <div className="switch which">
            {WHICH[kind].map(([c, name]) => (
              <button key={c} aria-pressed={c === card} onClick={() => setCard(c)}>
                {name}
              </button>
            ))}
          </div>
        )}
        {kind === 'cheat' && (
          <label className="size">
            It pays <b>{(cheat / 100).toFixed(cheat < 100 ? 1 : 0)}%</b> less than it promises
            <input
              className="slide"
              type="range"
              min={0}
              max={50}
              value={tiny ? 0 : cheat / 100}
              aria-valuetext={`${cheat / 100} percent`}
              onChange={e => setCheat(Number(e.target.value) * 100 || 30)}
            />
            {tiny && <small>Too small for Halley. It will miss this one.</small>}
          </label>
        )}
      </fieldset>
      <div className="go">
        <button className="b" onClick={() => setState({ going: true, error: null })}>
          {kind === 'nothing' ? 'Send nothing' : 'Break it'}
        </button>
      </div>
      {state.error && <Trouble>{state.error}</Trouble>}
    </>
  )
}

/** Between the change and the answer. Nobody has told Halley anything. */
function Looking({ r, mine }: { r: Data; mine: Mine | null }) {
  const now = useNow(true, 1_000)
  const since = r.changedAt ? Math.max(0, now - Date.parse(r.changedAt)) / 1_000 : 0
  return (
    <>
      <div role="status">
        <h1>{r.refusedAt ? <span className="alarm">The dollar did not come home.</span> : 'It is done. We were not told what.'}</h1>
        <p className="fact">{mine ? `You ${deed(mine.card, mine.cheat)}.` : 'Somebody changed one thing in this copy.'}</p>
      </div>
      <p className="hint" aria-hidden="true">
        {r.refusedAt ? 'Finding out where and why.' : <>Halley flies on and finds out by itself. {howLong(since)}.</>}
      </p>
      {!r.refusedAt && <Flying r={r} />}
    </>
  )
}

function Outcome({ r, mine }: { r: Data; mine: Mine | null }) {
  const { title, fact, more } = verdict(r, mine)
  return (
    <div className="beats" role="status">
      {title === r.answer?.answer.says && <p className="hint">Halley says</p>}
      <h1 className="longer">{title}</h1>
      {fact && <p className="fact">{fact}</p>}
      {more && <p>{more}</p>}
      {r.state === 'over' ? (
        <div className="go">
          <Link className="b" to="/break">
            Try to fool it again
          </Link>
          <Link className="b two" to="/size">
            Now ask about your own payment
          </Link>
        </div>
      ) : (
        <Waiting>{r.told ? 'Looking at what the money did' : 'Writing the answer on Stellar, so that we cannot change it'}</Waiting>
      )}
    </div>
  )
}

/** Money always has two decimals. */
const two = (atoms: string | bigint) => (Number(BigInt(atoms) / 100_000n) / 100).toFixed(2)
/** Two payments of 100 that were checked and signed before the change, and a contract that asks us first. */
function Money({ r }: { r: Data }) {
  const p = r.payment!
  // The three amounts on the page have to add up, so we subtract what is shown.
  const cents = (atoms: string) => BigInt(atoms) / 100_000n
  const lost = p.direct?.got ? (cents(p.arrives) - cents(p.direct.got)) * 100_000n : 0n
  const small = lost * 200n < BigInt(p.arrives)
  return (
    <section className="sheet">
      <h2>What it did to 100 dollars</h2>
      <p>
        Before anybody could change anything, a payer checked {POOL[p.leg]}, saw that {two(p.arrives)} would arrive, and signed. Then you
        had your turn, and the payment went out.
      </p>
      <div className="three">
        <div className="careless">
          <h3>Checked, then sent</h3>
          <p>
            {!p.direct
              ? 'It was never picked up.'
              : p.direct.got === null
                ? 'Stellar undid it. Ordinary protection was enough here.'
                : small
                  ? `${two(p.direct.got)} arrived. Nothing was lost.`
                  : `${two(p.direct.got)} arrived. That is ${two(lost)} less than the check had promised.`}
          </p>
          {p.direct && <Tx href={explorer.testnet(p.direct.hash)}>See it on Stellar</Tx>}
        </div>
        <div className="halley">
          <h3>The same, through Halley's guard</h3>
          <p>
            {!p.guarded
              ? 'It was never picked up.'
              : p.guarded.got === null
                ? p.direct?.got && small
                  ? 'Held back, because one price could not be trusted. This time it would have arrived in full.'
                  : 'Undone in the same moment. The payer still has all 100.'
                : `${two(p.guarded.got)} arrived. The payer accepts up to half a percent less.`}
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
        We asked them right after the change. {saw ? `${saw} of 5 noticed something.` : 'None of them noticed anything.'} A check says what
        would happen. It cannot take a payment back that is already on its way, and a contract cannot run one.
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
    ['Our own key lost its power over this copy', r.handOver?.hash, 'Stellar lists who may change it: one key, made in the browser.'],
    ['The change', played, 'Sent from the browser straight to Stellar.'],
    ['Our dollar was refused', trip?.hash, 'That is all we had to go by.'],
    ['Our answer, written down for good', r.told!.hash, 'Its fingerprint. Only after this did our program read the change.'],
  ]
  return (
    <section className="sheet">
      <h2>How do you know we did not peek?</h2>
      <p>
        You cannot know it for certain: a ledger is public. But you can see the order of events, and you can look for what a peeking program
        would never get wrong. Send a cheat of 0.3%, and Halley misses it.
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
      <p>Or let a program of yours do it, with random breaks:</p>
      <pre>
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
    ['Visitors', rounds.visitors],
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
            </dd>
            {seconds && <small>Half of the answers came within {howLong(seconds.middle)}</small>}
          </div>
        ))}
      </dl>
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
