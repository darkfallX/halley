import type { Incident, Loss, Replay, RuleReplay } from '@orbit/sdk'
import { memo, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { halley, plainly, sentence, useLoad, useNow } from '../lib/api.ts'
import { ago, clock, coins, howLong, short } from '../lib/format.ts'
import { homeAs, lostBy, sayingAt } from '../lib/playback.ts'
import { reasonOf, watched } from '../lib/watching.ts'
import { Trouble, Tx, Waiting } from '../parts/States.tsx'
import { goneBy } from '../lib/pools.ts'
import { Pools } from '../parts/Pools.tsx'

const PAST = [
  {
    name: 'february',
    tab: 'February',
    day: '22 February 2026',
    speed: 30,
    about:
      'Somebody emptied a small market for a treasury coin, USTRY, and set a false price. A lending pool believed it, and lent out far too much.',
  },
  {
    name: 'august',
    tab: 'August',
    day: '25 August 2026',
    speed: 1200,
    about: 'The Comet pool of BLND and USDC was drained in hundreds of small steps, over about 13 hours.',
  },
  {
    name: 'december',
    tab: 'December',
    day: '6 December 2026',
    speed: 60,
    about:
      'Six pools of the same kind were emptied, one after another, in about five minutes. When the first was empty, the other five were still full.',
  },
] as const
const SPEEDS = [10, 30, 60, 300, 1200, 3600]
const ORIGIN: Record<RuleReplay['origin'], string> = {
  'common practice': 'what most apps do',
  'what the pool did': 'what the pool did',
  ours: 'ours, set before we looked',
  afterwards: 'ours, made afterwards',
}
const SAYS = { ok: 'fine', alarm: 'stop', 'cannot tell': 'cannot tell' }

export default function Incidents() {
  const [params, setParams] = useSearchParams()
  const past = PAST.find(p => p.name === params.get('of')) ?? PAST[0]
  const { data, error, again } = useLoad(() => halley.replay(past.name), null, past.name)
  const [at, setAt] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<number>(past.speed)
  const replay = data?.replay
  // Starts a little before the trouble, so that there is something to see at once.
  const time = at ?? (replay ? Math.max(replay.from, (firstStop(replay) ?? replay.from) - Math.min(600, past.speed * 5)) : 0)
  const lap = replay?.rules.find(r => r.id === 'lap')
  const says = lap && sayingAt(lap, time)

  useEffect(() => {
    if (!playing || !replay) return
    let [frame, before, now] = [0, performance.now(), time]
    const step = (t: number) => {
      now = Math.min(replay.to, now + ((t - before) / 1000) * speed)
      before = t
      setAt(now)
      if (now >= replay.to) return setPlaying(false)
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [playing, replay, speed])

  const change = (name: string) => {
    setParams({ of: name }, { replace: true })
    setAt(null)
    setPlaying(false)
    setSpeed(PAST.find(p => p.name === name)!.speed)
  }
  const play = () => {
    if (replay && time >= replay.to) setAt(replay.from)
    setPlaying(!playing)
  }
  const dollar = homeAs(says?.why ?? '')
  const calm = says?.state === 'ok' ? 'A dollar would come home.' : 'Nobody could tell yet.'
  // More than a dollar for a dollar is a warning too.
  const stop = dollar && Number(dollar) < 1 ? `A dollar comes home as $${dollar}.` : 'Too good to be true.'
  return (
    <main className="page">
      <section className="lead">
        <div>
          <div className="switch" role="group" aria-label="Which incident">
            {PAST.map(p => (
              <button key={p.name} aria-pressed={p === past} onClick={() => change(p.name)}>
                {p.tab}
              </button>
            ))}
          </div>
          {error && !data ? (
            <>
              <h1>What went wrong.</h1>
              <Trouble again={again}>{error}</Trouble>
            </>
          ) : !replay ? (
            <>
              <h1>What went wrong.</h1>
              <Waiting>Playing back {past.day} from Stellar's own records</Waiting>
            </>
          ) : (
            <>
              <h1 className={says?.state === 'alarm' ? 'alarm' : ''}>{says?.state === 'alarm' ? stop : calm}</h1>
              <p className="fact clock">
                {clock(time * 1000)} UTC, {past.day}
              </p>
              {replay.kind ? <p>{goneBy(replay.kind, time)}</p> : <Lost losses={data.losses} at={time} />}
              <Player replay={replay} losses={data.losses} time={time} seek={t => (setPlaying(false), setAt(t))} lap={lap} />
              <div className="go">
                <button className="b" onClick={play}>
                  {playing ? 'Pause' : time >= replay.to ? 'Play again' : 'Play'}
                </button>
                <label className="b two speed">
                  Speed
                  <select value={speed} onChange={e => setSpeed(Number(e.target.value))}>
                    {SPEEDS.map(s => (
                      <option key={s} value={s}>
                        {s}x
                      </option>
                    ))}
                  </select>
                </label>
                {replay.firstLoss && (
                  <button
                    className="b two"
                    onClick={() => {
                      setPlaying(false)
                      setAt(replay.firstLoss! - 1)
                    }}
                  >
                    First loss
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </section>
      <div className="sheets">
        {data && replay && (
          <>
            {replay.kind && <Pools kind={replay.kind} />}
            <section className="sheet">
              <h2>{replay.kind ? 'Who would have said stop' : 'Who would have stopped it'}</h2>
              <p>{past.about} Halley did not exist then. This is a replay, and nothing is sent.</p>
              <ul className="rules">
                {replay.rules.map(r => (
                  <Rule key={r.id} rule={r} replay={replay} time={time} />
                ))}
              </ul>
              <p className="key">
                <span>
                  <i className="strip-ok" />
                  fine
                </span>
                <span>
                  <i className="strip-alarm" />
                  stop
                </span>
                <span>
                  <i className="strip-unsure" />
                  cannot tell
                </span>
              </p>
            </section>
            {data.scenarios.length > 0 && <Moments name={past.name} moments={data.scenarios} />}
          </>
        )}
        <Now />
        <Sources name={past.name} />
      </div>
    </main>
  )
}

const firstStop = (r: Replay) => r.rules.find(x => x.id === 'lap')?.stretches.find(s => s.state === 'alarm')?.from ?? r.firstLoss

function Lost({ losses, at }: { losses: Loss[]; at: number }) {
  const { count, usdc, xlm } = lostBy(losses, at)
  if (!count) return <p>Nothing has been lost yet.</p>
  return (
    <p>
      Lost so far: {[usdc && `${coins(usdc, 0)} USDC`, xlm && `${coins(xlm, 0)} XLM`].filter(Boolean).join(' and ')}, in {count}{' '}
      {count === 1 ? 'step' : 'steps'}.
    </p>
  )
}

/** One thin line of what a rule said, second by second. */
const Strip = memo(function Strip({ rule, from, to }: { rule: RuleReplay; from: number; to: number }) {
  return (
    <svg className="strip" viewBox="0 0 1000 10" preserveAspectRatio="none" aria-hidden="true">
      {rule.stretches.map(s => (
        <rect
          key={s.from}
          className={s.state === 'ok' ? 'ok' : s.state === 'alarm' ? 'alarmed' : 'unsure'}
          x={((s.from - from) / (to - from)) * 1000}
          width={Math.max(0.8, ((s.to - s.from) / (to - from)) * 1000)}
          height="10"
        />
      ))}
    </svg>
  )
})

function Player({
  replay: { from, to },
  losses,
  time,
  seek,
  lap,
}: {
  replay: Replay
  losses: Loss[]
  time: number
  seek: (to: number) => void
  lap: RuleReplay | undefined
}) {
  return (
    <div className="player">
      {lap && <Strip rule={lap} from={from} to={to} />}
      <svg className="losses" viewBox="0 0 1000 10" preserveAspectRatio="none" aria-hidden="true">
        {losses.map((l, i) => (
          <rect key={i} x={((l.at - from) / (to - from)) * 1000} width="1.2" height="10" />
        ))}
      </svg>
      <input
        type="range"
        min={from}
        max={to}
        step="1"
        value={Math.round(time)}
        aria-label="Time in the incident"
        aria-valuetext={`${clock(time * 1000)} UTC`}
        onChange={e => seek(Number(e.target.value))}
      />
      <p className="ends">
        <span>{clock(from * 1000)}</span>
        <span>The small marks below the line are losses</span>
        <span>{clock(to * 1000)}</span>
      </p>
    </div>
  )
}

function Rule({ rule: r, replay, time }: { rule: RuleReplay; replay: Replay; time: number }) {
  const says = sayingAt(r, time)
  const early = r.firstAlarm?.beforeFirstLoss
  const all = r.atLosses.refused + r.atLosses.allowed + r.atLosses.unsure
  return (
    <li>
      <div className="rule-top">
        <h3>{r.name}</h3>
        <span className="tag">{ORIGIN[r.origin]}</span>
        <b className={says?.state === 'alarm' ? 'alarm' : ''}>{says ? SAYS[says.state] : ''}</b>
      </div>
      <div className="with-line">
        <Strip rule={r} from={replay.from} to={replay.to} />
        <i style={{ left: `${((time - replay.from) / (replay.to - replay.from)) * 100}%` }} />
      </div>
      <p>
        {says && (
          <>
            Since {clock(says.from * 1000)}: {says.why}.
          </>
        )}
      </p>
      <small>
        {r.firstAlarm
          ? `First said stop ${early === null || early === undefined ? 'later' : early > 0 ? `${howLong(early)} before the first loss` : `${howLong(-early)} after the first loss`}. `
          : 'Never said stop. '}
        Just before each loss it said stop {r.atLosses.refused} of {all} times.
      </small>
    </li>
  )
}

function Moments({ name, moments }: { name: string; moments: { id: string; title: string; at: number; changed: string | null }[] }) {
  const go = useNavigate()
  const [state, setState] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null })
  const fork = async (moment: string) => {
    setState({ busy: moment, error: null })
    try {
      const { id } = await halley.startPlan({ dataset: name, moment })
      go(`/plan/${id}`)
    } catch (error) {
      setState({ busy: null, error: plainly(error) })
    }
  }
  return (
    <section className="sheet">
      <h2>Trade through it yourself</h2>
      <p>We rebuild one second of that day on test pools, and you decide what to approve.</p>
      {state.error && <Trouble>{state.error}</Trouble>}
      <ul className="rows">
        {moments.map(m => (
          <li key={m.id}>
            <div>
              <h3>{m.title}</h3>
              <small>
                {clock(m.at * 1000)} UTC{m.changed ? `. We changed one thing: ${m.changed}` : ', exactly as recorded'}
              </small>
            </div>
            <button className="b two" disabled={state.busy !== null} onClick={() => fork(m.id)}>
              {state.busy === m.id ? 'Building' : 'Rebuild it'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** It was bad when we last could tell. Since then we have not been able to find out. */
// Keep the original observation intact. This one was a pricing error in our own path calculation.
const FALSE_ALARM = '5f6109a6-bc7d-4622-82e9-579929932bc5'
const unsure = (i: Incident) => i.detail.now === 'unknown' || i.detail.now === 'stale'
function Reason({ of }: { of: Incident }) {
  const reason = reasonOf(of)
  if (!reason) return null
  return (
    <p>
      {sentence(reason.text)} {reason.look && <Tx href={`/v1/mirror/looks/${reason.look}`}>See the look that shows it</Tx>}
    </p>
  )
}
const WHERE = { mainnet: 'real network', testnet: 'test network', halley: 'our own fault' }
function Now() {
  const { data, error, again } = useLoad(() => halley.openFirst(), 20_000)
  const { data: mirror, error: blind } = useLoad(halley.mirror, 30_000)
  const open = data?.filter(i => !i.ended && i.network === 'mainnet').length ?? 0
  const now = useNow(true, 10_000)
  const [most, setMost] = useState(3)
  return (
    <section className="sheet">
      <h2>What we see now</h2>
      {error && <Trouble again={again}>{error}</Trouble>}
      {!data && !error && <Waiting>Getting the list</Waiting>}
      {blind && <Trouble>We could not find out how old our last look at the real network is.</Trouble>}
      {data && mirror && !error && !blind && <p className="fact">{watched(mirror, open, now)}</p>}
      {data && data.length > 0 && (
        <ul className="rows">
          {data.slice(0, most).map(i => (
            <li key={i.id}>
              <div>
                {i.id === FALSE_ALARM ? (
                  <>
                    <h3>False alarm on the $10 route</h3>
                    <p>We counted a repeated trade incorrectly on December 25. The Stellar DEX was working. We fixed our calculation.</p>
                  </>
                ) : (
                  <>
                    <h3>{i.title.replace(/[0-9a-f]{64}/g, id => short(id))}</h3>
                    <Reason of={i} />
                  </>
                )}
                <small>
                  {i.id === FALSE_ALARM ? WHERE.halley : WHERE[i.network]}. Began {ago(i.started, now)}
                  {i.ended ? `, ${i.detail.limit ? 'closed' : 'over'} ${ago(i.ended, now)}` : ''}
                  {typeof i.detail.outcome === 'string' && `. ${sentence(i.detail.outcome)}`}
                </small>
              </div>
              <b className={i.ended || i.severity === 'lost sight' || unsure(i) ? '' : 'alarm'}>
                {i.ended
                  ? i.detail.limit
                    ? 'Did not get better'
                    : 'Over'
                  : unsure(i)
                    ? 'Cannot tell now'
                    : sentence(i.severity).slice(0, -1)}
              </b>
            </li>
          ))}
        </ul>
      )}
      {data && data.length > most && (
        <div className="go">
          <button className="b two small" onClick={() => setMost(most + 20)}>
            Show older ones
          </button>
        </div>
      )}
    </section>
  )
}

function Sources({ name }: { name: string }) {
  const { data, error, again } = useLoad(halley.datasets)
  const of = data?.find(d => d.name === name)
  return (
    <section className="sheet">
      <h2>Where the record comes from</h2>
      {error && <Trouble again={again}>{error}</Trouble>}
      {of && (
        <>
          <p>
            {of.ledgers.count.toLocaleString('en-US')} of Stellar's own ledgers, from {of.ledgers.first} to {of.ledgers.last}, taken from
            its public archive. Anyone can fetch them again and compare.
          </p>
          <details>
            <summary>What it cannot show</summary>
            <ul className="notes">
              {of.notes.map(n => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  )
}
