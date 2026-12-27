import { type JourneyInfo, type LegInfo, OUR_SIDE, type OrbitLeg, type OrbitNews, type Run, isOurs, whereAndWhy } from '@orbit/sdk'
import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { halley, isLost, plainly, sentence, useLoad, useNow, useStatus } from '../lib/api.ts'
import { ago, coins, explorer, howLong, tally } from '../lib/format.ts'
import { type Progress, type StepNow, fresh, isOver, learn, whereNow } from '../lib/progress.ts'
import { way, wayEnded } from '../lib/way.ts'
import { Ring } from '../parts/Ring.tsx'
import { NotHere, SettingUp, Trouble, Tx, Waiting } from '../parts/States.tsx'

type Live = { progress: Progress; run: Run | null; error: string | null; lost: boolean; again: () => void }

/** Follows one run from its first event to its last, wherever we join. */
function useRun(id: string | undefined): Live {
  const [state, setState] = useState<{ id: string | undefined; progress: Progress; run: Run | null; error: string | null; lost: boolean }>({
    id,
    progress: fresh,
    run: null,
    error: null,
    lost: false,
  })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!id) return
    let gone = false
    setState({ id, progress: fresh, run: null, error: null, lost: false })
    const save = (change: Partial<typeof state>) => gone || setState(old => ({ ...old, ...change }))
    void (async () => {
      try {
        save({ run: await halley.run(id) })
        let progress = fresh
        for await (const event of halley.watch(id)) {
          if (gone) return
          progress = learn(progress, event)
          save({ progress })
        }
        save({ run: await halley.run(id) })
      } catch (error) {
        save({ error: plainly(error), lost: isLost(error) })
      }
    })()
    return () => void (gone = true)
  }, [id, round])
  const current = state.id === id ? state : { progress: fresh, run: null, error: null, lost: false }
  return { ...current, again: () => setRound(n => n + 1) }
}

export default function Fly() {
  const { id } = useParams()
  const live = useRun(id)
  const trips = useLoad(halley.journeys)
  const trip = trips.data?.find(t => t.id === live.run?.route)
  const { progress, run } = live
  const { data: news } = useStatus()
  // Without a dollar of their own, visitors see how the public one is doing.
  const ring = !id
    ? { at: news?.dollar === 'stopped' || news?.onHold ? ('lost' as const) : 0 }
    : progress.done && run
      ? wayEnded(run, progress, trip)
      : way(run?.route ?? 'R01', progress, trip)

  return (
    <main className="page">
      <section className="top">
        <Ring key={id} {...ring}>
          {id ? <Following live={live} trip={trip} /> : <Send />}
        </Ring>
        {id ? <Under live={live} /> : <SettingUp />}
      </section>
      <div className="sheets">
        {run?.route === 'R10' && <Legs run={run} progress={progress} />}
        <PublicDollar />
        <LongWay />
        <Trips trips={trips.data} error={trips.error} again={trips.again} />
      </div>
    </main>
  )
}

/** Starts something, then goes to its own page, so that a refresh or a shared link still follows it. */
function useStart() {
  const go = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const start = async (what: string, work: () => Promise<{ id: string }>) => {
    setBusy(what)
    setError(null)
    try {
      const { id } = await work()
      go(`/fly/${id}`)
      scrollTo({ top: 0 })
    } catch (e) {
      setError(plainly(e))
    } finally {
      setBusy(null)
    }
  }
  return { start, busy, error }
}

function Send() {
  const [amount, setAmount] = useState('1')
  const { start, busy, error } = useStart()
  const usual = useLoad(halley.routes).data?.find(r => r.route === 'R01')?.seconds
  const wrong = !/^\d{1,4}(\.\d{1,7})?$/.test(amount) || Number(amount) < 0.001 || Number(amount) > 1000
  const send = (e: FormEvent) => {
    e.preventDefault()
    if (!wrong) void start('R01', () => halley.startLap(amount))
  }
  return (
    <>
      <h1>Send your own dollar.</h1>
      <p>Out through one pool and home through another, on Stellar's test network. No wallet.</p>
      <form className="ask" onSubmit={send}>
        <label>
          <span className="unseen">Test dollars</span>
          <input
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            aria-invalid={wrong}
            aria-describedby="amount-help"
            onChange={e => setAmount(e.target.value.trim())}
          />
        </label>
        <button className="b" disabled={busy !== null || wrong}>
          {busy ? 'Sending' : 'Send it'}
        </button>
      </form>
      <p id="amount-help" className={wrong ? 'hint alarm' : 'hint'}>
        {wrong
          ? 'Choose an amount from 0.001 to 1000.'
          : usual
            ? `Usually ${howLong(usual)}, there and back.`
            : 'Under a minute, there and back.'}
      </p>
      {error && <Trouble>{error}</Trouble>}
    </>
  )
}

function Following({ live, trip }: { live: Live; trip: JourneyInfo | undefined }) {
  const { progress: p, run, error } = live
  const now = useNow(!p.done, 500)
  if (error && !run)
    return (
      <NotHere of={{ ...live, data: null }} what="lap">
        <Link className="b" to="/fly">
          Send a new one
        </Link>
      </NotHere>
    )
  if (!run)
    return (
      <>
        <h1>Looking for it.</h1>
        <Waiting>Asking Halley where this dollar is</Waiting>
      </>
    )
  const seconds = p.startedAt ? (Date.parse(p.done && p.at ? p.at : new Date(now).toISOString()) - Date.parse(p.startedAt)) / 1000 : 0
  return (
    <div aria-live="polite">
      {p.done ? (
        <Ended run={run} p={p} seconds={seconds} />
      ) : run.route === 'R01' ? (
        <LapNow p={p} />
      ) : run.route === 'R10' ? (
        <OrbitNow p={p} />
      ) : (
        <TripNow p={p} trip={trip} />
      )}
    </div>
  )
}

/** What belongs to the ring but would crowd it. */
function Under({ live }: { live: Live }) {
  const { progress: p, run, error, again } = live
  const now = useNow(!p.done, 500)
  if (!run) return null
  return (
    <div className="under">
      {run.route === 'R01' && <Marks steps={p.steps} names={['Pool A', 'Pool C', 'The guard']} />}
      {error && <Trouble again={again}>We lost touch with it. {error}</Trouble>}
      {!p.done && <SettingUp />}
      {!p.done && p.startedAt && <p className="hint">{howLong((now - Date.parse(p.startedAt)) / 1000)} so far</p>}
      {p.done && (
        <div className="go">
          <Link className="b" to="/fly">
            Send another
          </Link>
          {(run.report ?? run.journey ?? run.orbit) && (
            <Link className="b two" to={`/receipt/${run.id}`}>
              See the receipt
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

/** What is happening to a lap this second, from the events that Halley records. */
function LapNow({ p }: { p: Progress }) {
  const step = p.steps[p.now]
  const atoms = (n: string | undefined) => (n ? coins(n) : '')
  if (!step)
    return (
      <>
        <h1>Getting ready.</h1>
        <p>
          {p.state === 'REQUESTED' ? 'Others are flying, so yours waits its turn.' : 'Checking the pools and the prices before it leaves.'}
        </p>
      </>
    )
  if (p.now === 2)
    return (
      <>
        <h1>Now a trade that must be refused.</h1>
        <p>10,000 is far too much for Pool A. Our guard has to say no.</p>
        {step.refusedWith !== undefined && <p className="fact">Refused, and written on Stellar.</p>}
      </>
    )
  const say: Record<string, string> = {
    OBSERVED: `Asking ${step.venue} for its price`,
    QUOTED: `${step.venue} offers ${atoms(step.quote)}`,
    SIMULATED: 'Trying it out first, without sending anything',
    POLICY_CHECKED: 'Our guard allows it',
    RESERVED: 'Our guard allows it',
    AUTHORIZED: 'Signed',
    SUBMITTED: 'Sent to Stellar, waiting for it to settle',
    CONFIRMED: 'Settled on Stellar. Counting what arrived',
    RECONCILED: `${atoms(step.paid)} went in. ${atoms(step.received)} came out.`,
  }
  return (
    <>
      <h1>{p.now === 0 ? 'Out through Pool A.' : 'Home through Pool C.'}</h1>
      <p className="fact">{say[step.to] ?? 'On its way'}</p>
    </>
  )
}

function TripNow({ p, trip }: { p: Progress; trip: JourneyInfo | undefined }) {
  const step = trip?.steps[p.now]
  if (!step)
    return (
      <>
        <h1>{trip?.name ?? 'Getting ready'}.</h1>
        <p>Waiting for a free account.</p>
      </>
    )
  const hash = p.steps[p.now]?.hash
  return (
    <>
      <p className="fact">{step.app}</p>
      <h1 className="longer">{step.what}.</h1>
      <p>
        Step {p.now + 1} of {trip.steps.length}
        {hash && (
          <>
            . <Tx href={link(hash)}>See it on the public record</Tx>
          </>
        )}
      </p>
    </>
  )
}

const LEG_WORDS: Record<string, string> = {
  exchange: 'It becomes another coin.',
  choose: 'The guard checks the price.',
  lend: 'It gets lent out.',
  cross: 'It leaves Stellar.',
}
function OrbitNow({ p }: { p: Progress }) {
  const legs = p.steps.filter(Boolean)
  const carrying = legs.findLast(s => LEG_WORDS[s.leg ?? ''])
  const over = legs.filter(isOver).length
  return (
    <>
      <h1>{carrying ? LEG_WORDS[carrying.leg!] : 'Setting off.'}</h1>
      <p>{over} of 12 parts have finished. The dollar goes through four apps in turn, while eight more trials run beside it.</p>
      {carrying?.left && <p className="fact">{coins(carrying.left)} flies on.</p>}
    </>
  )
}

function Ended({ run, p, seconds }: { run: Run; p: Progress; seconds: number }) {
  const { report, journey, orbit } = run
  if (run.cancelled)
    return (
      <>
        <h1>Called off.</h1>
        <p>It never left, so nothing was spent.</p>
      </>
    )
  if (p.state === 'COMPLETED') {
    const back = report
      ? [report.accounting.deployed, report.accounting.returned]
      : orbit?.dollar?.ended
        ? [orbit.dollar.started, orbit.dollar.ended]
        : journey?.dollar?.left
          ? ['10000000', journey.dollar.left]
          : null
    return (
      <>
        <h1>{back ? 'Home.' : 'All of it worked.'}</h1>
        {back && (
          <p className="fact">
            {coins(back[0]!)} went out. {coins(back[1]!)} came home.
          </p>
        )}
        <p>
          {report
            ? `It took ${howLong(seconds)}. The pools and the guard's checks cost the rest.`
            : orbit
              ? `${orbit.counts.completed} of ${orbit.counts.eligible} parts finished, in ${howLong(seconds)}.`
              : `${journey?.name ?? 'The trip'}: ${journey?.steps.length ?? p.steps.length} steps, in ${howLong(seconds)}.`}
        </p>
      </>
    )
  }
  const stop = report?.stoppedAt
  const failed = isOurs(journey?.problem) ? undefined : journey?.steps.find(s => s.result === 'failed')
  const leg = orbit?.legs.find(l => l.result === 'stopped' && !isOurs(l.why))
  const said = stop && whereAndWhy(stop)
  const where = stop?.fault === 'route' ? said!.place : failed?.app
  // We looked, and cannot tell which place it was.
  const unclear = stop?.fault === 'route' && !where
  if (!where && !leg && !unclear) return <Dropped run={run} p={p} />
  return (
    <>
      <h1>{where ? `Stopped at ${where}.` : unclear ? 'Stopped.' : 'One part stopped.'}</h1>
      <p className="fact">{leg ? `${leg.name}: ${leg.why}.` : sentence(said?.why ?? failed?.why ?? 'it did not go through')}</p>
      {report && !p.late && (
        <p>
          {coins(report.accounting.returned)} came home, and {coins(report.accounting.leftOver)} is still in the other coin.
        </p>
      )}
      {report && p.late && (
        <p>
          That left {coins(report.accounting.leftOver)} in the other coin. Halley traded it home later: {coins(p.late.received)} came home,{' '}
          {howLong(p.late.seconds)} after the dollar left. <Tx href={link(p.late.hash)}>See it on the public record</Tx>
        </p>
      )}
    </>
  )
}

/** It ended because of us. Red is only for a dollar that something out there stopped. */
function Dropped({ run: { report, journey, orbit, route }, p }: { run: Run; p: Progress }) {
  const why = (report?.stoppedAt?.reason ?? journey?.problem ?? orbit?.legs.find(l => l.why)?.why ?? p.reason)?.replace(OUR_SIDE, '')
  const passed = p.steps.filter(isOver).length
  const now = route === 'R01' ? whereNow(p) : passed ? '' : 'It never left, so nothing was spent.'
  return (
    <>
      <h1>We dropped this one.</h1>
      <p className="fact">{why ? sentence(why) : 'It ended before anything could stop it.'}</p>
      <p>
        That is our own fault, and says nothing about the {route === 'R01' ? 'pools' : 'apps'}.{' '}
        {report?.homeAfter ? 'Nothing was lost.' : now} {p.late && <Tx href={link(p.late.hash)}>See it on the public record</Tx>}
      </p>
    </>
  )
}

const link = (hash: string) => (hash.startsWith('0x') ? explorer['arc-testnet'](hash) : explorer.testnet(hash))
/** The steps so far, each with its own entry on Stellar's public record. */
const Marks = ({ steps, names }: { steps: StepNow[]; names: string[] }) => (
  <ol className="marks">
    {names.map((name, i) => {
      const s = steps[i]
      return (
        <li key={name} className={isOver(s) ? 'done' : s ? 'now' : ''}>
          {s?.hash ? <Tx href={link(s.hash)}>{name}</Tx> : name}
        </li>
      )
    })}
  </ol>
)

function Legs({ run, progress }: { run: Run; progress: Progress }) {
  const legs: (Partial<OrbitLeg> & Pick<LegInfo, 'id'>)[] =
    run.orbit?.legs ??
    progress.steps.filter(Boolean).map(s => ({
      id: s.leg!,
      name: s.leg!,
      ...(s.child ? { child: { id: s.child, state: s.ended ?? 'on its way', signed: null } } : {}),
    }))
  if (!legs.length) return null
  return (
    <section className="sheet">
      <h2>The parts of this orbit</h2>
      <ul className="rows">
        {legs.map(l => (
          <li key={l.id}>
            <div>
              <b>{l.name}</b>
              {l.carries && <span className="tag gold">carries the dollar</span>}
            </div>
            <span>
              {isOurs(l.why) ? 'dropped by us' : (l.result ?? l.child?.state)}
              {l.why ? `: ${l.why.replace(OUR_SIDE, '')}` : ''}
            </span>
            {l.child && run.orbit && (
              <Link className="tx" to={`/receipt/${l.child.id}`}>
                Receipt
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The first sentence, or two when the first alone says little. The rest is on the trip's own page. */
const inShort = (about: string) => about.match(/^.{40,}?\.(?= |$)/)?.[0] ?? about
const soon = (seconds: number) => (seconds > 0 ? `in ${howLong(seconds)}` : 'any moment now')

function PublicDollar() {
  const { data, error, again } = useStatus()
  const now = useNow()
  const next = data?.everyMinutes && data.laps[0] ? (Date.parse(data.laps[0].at) + data.everyMinutes * 60_000 - now) / 1000 : null
  const last = data?.lastLap?.report?.accounting
  return (
    <section className="sheet">
      <h2>The public dollar</h2>
      <p>
        One dollar goes round by itself, all day. Nobody presses anything.
        {data?.record?.due ? ` ${tally(data.record).join(' ')}` : ''}
      </p>
      {error && (
        <Trouble again={again}>
          {data ? 'We lost touch, so this may be old. ' : ''}
          {error}
        </Trouble>
      )}
      {!data && !error && <Waiting>Asking where it is</Waiting>}
      {data?.onHold && (
        <Trouble>Laps are on hold, because money did not add up: {data.onHold.why}. None leaves until a person has looked.</Trouble>
      )}
      {data && (
        <>
          <dl className="facts">
            <Fact name="Last came home">{data.lastHome ? ago(data.lastHome, now) : 'Not yet'}</Fact>
            <Fact name="Came home as">{last ? coins(last.returned) : 'Not known'}</Fact>
            <Fact name="Next lap">
              {data.travelling
                ? 'Flying now'
                : data.onHold
                  ? 'On hold'
                  : data.settingUp
                    ? 'After setting up'
                    : next === null
                      ? 'Not planned'
                      : soon(next)}
            </Fact>
            <Fact name="Waiting to fly">{data.waiting}</Fact>
          </dl>
          {data.laps.length === 0 ? (
            <p>No laps here yet. The first one starts by itself.</p>
          ) : (
            <>
              <h3>{data.laps.length === 1 ? 'The first lap' : `The last ${data.laps.length} laps`}</h3>
              <Dots flights={data.laps} />
            </>
          )}
        </>
      )}
    </section>
  )
}

const HOW = { home: 'Came home', stopped: 'Stopped', 'our fault': 'Dropped by us', 'not sent': 'Kept back', flying: 'Flying' }
/** One dot for each flight, the oldest first. Each leads to its own page. */
function Dots({ flights }: { flights: Pick<OrbitNews, 'id' | 'at' | 'how'>[] }) {
  const now = useNow()
  return (
    <>
      <ul className="dots">
        {flights.toReversed().map(f => {
          const what = `Left ${ago(f.at, now)}. ${HOW[f.how]}`
          return (
            <li key={f.id}>
              <Link className={f.how} to={`/fly/${f.id}`} aria-label={what} title={what} />
            </li>
          )
        })}
      </ul>
      <p className="key">
        <span>
          <i className="home" />
          came home
        </span>
        <span>
          <i className="stopped" />
          stopped
        </span>
        <span>
          <i />
          flying, or our own fault
        </span>
      </p>
    </>
  )
}

/** The same thing, only further: a dollar that goes through real apps, and also leaves by itself. */
function LongWay() {
  const { data } = useStatus()
  const now = useNow()
  if (!data?.orbits.everyMinutes) return null
  const { everyMinutes, next, latest } = data.orbits
  const last = latest.find(o => o.how !== 'flying')
  const ended = last && new Date(Date.parse(last.at) + (last.seconds ?? 0) * 1_000).toISOString()
  return (
    <section className="sheet">
      <h2>The long way round</h2>
      <p>
        {everyMinutes === 60 ? 'Once an hour' : `Every ${howLong(everyMinutes * 60)}`}, a dollar goes through four real apps, over to
        another network and back.
      </p>
      <dl className="facts">
        <Fact name={last ? `${HOW[last.how]}${last.place ? ` at ${last.place}` : ''}` : 'Came home'}>
          {ended ? ago(ended, now) : 'Not yet'}
        </Fact>
        {last?.how === 'home' && (
          <>
            <Fact name="Came home as">{coins(last.ended!)}</Fact>
            <Fact name="Was away for">{howLong(last.seconds!)}</Fact>
          </>
        )}
        <Fact name="Next one">
          {latest[0]?.how === 'flying' ? 'Flying now' : data.onHold ? 'On hold' : soon((Date.parse(next!) - now) / 1000)}
        </Fact>
      </dl>
      {last?.why && <p>{sentence(last.why.replace(OUR_SIDE, ''))}</p>}
      {latest.length > 0 && (
        <>
          <h3>{latest.length === 1 ? 'The first one' : `The last ${latest.length}`}</h3>
          <Dots flights={latest} />
        </>
      )}
    </section>
  )
}
export const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
)

function Trips({ trips, error, again }: { trips: JourneyInfo[] | null; error: string | null; again: () => void }) {
  const history = useLoad(halley.routes, 20_000)
  const { start, busy, error: failed } = useStart()
  const past = (route: string) => {
    const h = history.data?.find(r => r.route === route)
    if (!h?.tried) return 'Not flown here yet'
    const time = h.seconds && howLong(h.seconds)
    if (h.tried === 1) return h.completed ? `The last one finished${time ? ` in ${time}` : ''}` : 'The last one did not finish'
    return `${h.completed === h.tried ? 'All' : h.completed} of the last ${h.tried} finished${time ? `, usually in ${time}` : ''}`
  }
  return (
    <section className="sheet">
      <h2>Fly it through real apps</h2>
      <p>These are the apps' own test versions, and real transactions between them.</p>
      {failed && <Trouble>{failed}</Trouble>}
      {error && <Trouble again={again}>{error}</Trouble>}
      {!trips && !error && <Waiting>Getting the list</Waiting>}
      {trips && (
        <ul className="rows trips">
          <li className="first">
            <div>
              <h3>The Full Orbit</h3>
              <p>One dollar through all four apps, off to another network and back.</p>
              <small>{past('R10')}</small>
            </div>
            <button className="b" disabled={busy !== null} onClick={() => start('R10', halley.startOrbit.bind(halley, undefined))}>
              {busy === 'R10' ? 'Starting' : 'Start one'}
            </button>
          </li>
          {trips.map(t => (
            <li key={t.id}>
              <div>
                <h3>{t.name}</h3>
                <p>{inShort(t.about)}</p>
                <small>{past(t.id)}</small>
              </div>
              <button className="b two" disabled={busy !== null} onClick={() => start(t.id, () => halley.startJourney(t.id))}>
                {busy === t.id ? 'Starting' : 'Send one'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
