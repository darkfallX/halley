import type { Arm, Experiment, ExperimentReport, ScenarioInfo } from '@orbit/sdk'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { halley, plainly, sentence, useLoad, useNow } from '../lib/api.ts'
import { howLong } from '../lib/format.ts'
import { NotHere, SettingUp, Trouble, Waiting } from '../parts/States.tsx'
import { Timeline } from '../parts/Timeline.tsx'
import { useSky } from '../sky/Sky.tsx'

export default function Break() {
  const { id } = useParams()
  return id ? <One key={id} id={id} /> : <All />
}

function All() {
  const list = useLoad(halley.scenarios)
  const recorded = useLoad(halley.recorded)
  const go = useNavigate()
  const [state, setState] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null })
  const lead = useRef<HTMLDivElement>(null)
  const [aimed, setAimed] = useState(false)
  useSky({ route: 'break', names: [['', aimed ? 'This one' : '']], blocked: aimed, words: () => lead.current })
  const start = async (scenario: string) => {
    setState({ busy: scenario, error: null })
    try {
      const { id } = await halley.startExperiment(scenario)
      go(`/break/${id}`)
    } catch (error) {
      setState({ busy: null, error: plainly(error) })
    }
  }
  const breakFirst = () => start('poor-execution')
  return (
    <main className="page">
      <section className="lead">
        <div ref={lead}>
          <h1>Break it.</h1>
          <p>
            We make new test pools just for you, break one, and send three traders in: one to a healthy copy, one with no protection, and
            one with Halley.
          </p>
          <div className="go">
            <button
              className="b"
              disabled={state.busy !== null}
              onClick={breakFirst}
              onMouseEnter={() => setAimed(true)}
              onMouseLeave={() => setAimed(false)}
              onFocus={() => setAimed(true)}
              onBlur={() => setAimed(false)}
            >
              {state.busy === 'poor-execution' ? 'Starting' : 'Make a pool cheat'}
            </button>
            <a className="b two" href="#more">
              See all twelve
            </a>
          </div>
          <p className="hint">It promises one price and pays 10% less. About three minutes.</p>
          {state.error && <Trouble>{state.error}</Trouble>}
          <SettingUp />
        </div>
      </section>
      <div className="sheets" id="more">
        <section className="sheet">
          <h2>Twelve ways to break it</h2>
          <p>Only things made for the experiment can break. Real apps and the public dollar are never touched.</p>
          {list.error && <Trouble again={list.again}>{list.error}</Trouble>}
          {!list.data && !list.error && <Waiting>Getting the list</Waiting>}
          <ul className="rows">
            {list.data?.map(s => {
              const old = recorded.data?.find(r => r.kind === 'experiment' && r.name === s.id)
              return (
                <li key={s.id}>
                  <div>
                    <h3>{s.title}</h3>
                    <p>{s.fault}.</p>
                    <small>
                      About {howLong(s.seconds)}
                      {old && (
                        <>
                          .{' '}
                          <Link className="tx" to={`/break/${old.id}`}>
                            See one we ran
                          </Link>
                        </>
                      )}
                    </small>
                  </div>
                  <button className="b two" disabled={state.busy !== null} onClick={() => start(s.id)}>
                    {state.busy === s.id ? 'Starting' : 'Break it'}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      </div>
    </main>
  )
}

const ended = (e: Experiment | null) => !!e?.report && e.state !== 'running' && e.state !== 'waiting'
/** A live experiment, or one whose signed files came with this copy. */
async function find(id: string): Promise<Experiment> {
  try {
    return await halley.experiment(id)
  } catch (error) {
    const kept = await halley.evidenceFiles(id).catch(() => null)
    if (!kept?.['experiment.json']) throw error
    const report = JSON.parse(kept['experiment.json']) as ExperimentReport
    return { id, scenario: report.scenario, state: report.state, createdAt: report.startedAt, timeline: report.timeline, report }
  }
}

const ARMS: [Arm, string][] = [
  ['control', 'The healthy copy'],
  ['careless', 'No protection'],
  ['halley', 'With Halley'],
]
function One({ id }: { id: string }) {
  const [finished, setFinished] = useState(false)
  const load = useLoad(
    async () => {
      const found = await find(id)
      setFinished(ended(found))
      return found
    },
    finished ? null : 1_500,
    id,
  )
  const { data: e, error } = load
  const scenarios = useLoad(halley.scenarios)
  const info = scenarios.data?.find(s => s.id === e?.scenario)
  const now = useNow(!finished)
  const lead = useRef<HTMLDivElement>(null)
  const last = e?.timeline.findLast(m => m.what === 'fault' || m.what === 'restore')
  const broken = !finished && last?.what === 'fault'
  useSky({ route: 'break', names: [['', broken ? 'Broken on purpose' : '']], stopped: broken, words: () => lead.current })
  const newest = e?.timeline.at(-1)
  return (
    <main className="page">
      <section className="lead">
        <div ref={lead}>
          {error && !e ? (
            <NotHere of={load} what="experiment">
              <Link className="b" to="/break">
                Break something
              </Link>
            </NotHere>
          ) : !e ? (
            <>
              <h1>One moment.</h1>
              <Waiting>Looking for this experiment</Waiting>
            </>
          ) : ended(e) ? (
            <Outcome e={e} info={info} />
          ) : (
            <div aria-live="polite">
              <h1 className="longer">{broken ? <span className="alarm">It is broken now.</span> : (info?.title ?? 'Breaking it.')}</h1>
              <p className="fact">{newest ? `${newest.text}.` : 'Waiting for its turn.'}</p>
              <p className="hint">
                {howLong((now - Date.parse(e.createdAt)) / 1000)} so far{info ? `, of about ${howLong(info.seconds)}` : ''}
              </p>
            </div>
          )}
        </div>
      </section>
      {e && (
        <div className="sheets">
          {e.report && ended(e) && <Shown report={e.report} />}
          <section className="sheet">
            <h2>{ended(e) ? 'Every step' : 'So far'}</h2>
            {info && <p>What should happen: {info.expect}.</p>}
            {e.timeline.length ? (
              <Timeline moments={e.timeline} live={!ended(e)} />
            ) : (
              <Waiting>Nothing yet. Another experiment may be running first</Waiting>
            )}
          </section>
        </div>
      )}
    </main>
  )
}

function Outcome({ e, info }: { e: Experiment; info: ScenarioInfo | undefined }) {
  const r = e.report!
  const good = r.checks.filter(c => c.ok).length
  const words =
    { 'as expected': 'Halley held.', 'not as expected': 'Halley did not hold.', 'could not finish': 'It could not finish.' }[
      r.state as string
    ] ?? 'Finished.'
  return (
    <div aria-live="polite">
      <h1 className={r.state === 'not as expected' ? 'alarm' : ''}>{words}</h1>
      <p className="fact">{r.problem ? `${sentence(r.problem)} That is our own fault, not an answer.` : info?.title}</p>
      <p>
        {good} of {r.checks.length} checks came out as they should, in{' '}
        {howLong((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000)}.
      </p>
      <div className="go">
        <Link className="b" to={`/receipt/${e.id}`}>
          See the receipt
        </Link>
        <Link className="b two" to="/break">
          Break something else
        </Link>
      </div>
    </div>
  )
}

const Shown = ({ report: r }: { report: ExperimentReport }) => (
  <section className="sheet">
    <h2>What each trader got</h2>
    <div className="three">
      {ARMS.filter(([a]) => r.outcome[a]).map(([a, name]) => (
        <div key={a} className={a}>
          <h3>{name}</h3>
          <p>{sentence(r.outcome[a]!)}</p>
        </div>
      ))}
    </div>
    {r.limits.length > 0 && (
      <>
        <h3>What this does not show</h3>
        <ul className="notes">
          {r.limits.map(l => (
            <li key={l}>{sentence(l)}</li>
          ))}
        </ul>
      </>
    )}
  </section>
)
