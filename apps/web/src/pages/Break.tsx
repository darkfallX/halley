import type { Arm, Experiment, ExperimentReport, ScenarioInfo } from '@orbit/sdk'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { halley, plainly, sentence, useLoad, useNow } from '../lib/api.ts'
import { howLong } from '../lib/format.ts'
import { Ring } from '../parts/Ring.tsx'
import { Start, Wait } from '../parts/Start.tsx'
import { NotHere, SettingUp, Trouble, Waiting } from '../parts/States.tsx'
import { Timeline } from '../parts/Timeline.tsx'
import { EXAMPLE } from '../words.ts'
import { Score } from './Round.tsx'

export default function Break() {
  const { id } = useParams()
  return id ? <One key={id} id={id} /> : <All />
}

function All() {
  const rounds = useLoad(halley.rounds, 5_000)
  const list = useLoad(halley.scenarios)
  const recorded = useLoad(halley.recorded)
  const go = useNavigate()
  const [all, setAll] = useState(false)
  const [state, setState] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null })
  const start = async (scenario: string) => {
    setState({ busy: scenario, error: null })
    try {
      const { id } = await halley.startExperiment(scenario)
      go(`/break/${id}`)
    } catch (error) {
      setState({ busy: null, error: plainly(error) })
    }
  }
  return (
    <main className="page">
      <section className="top">
        <Ring>
          <h1>Break it in secret.</h1>
          <p>Pick a fault in your own test pool. Can Halley spot what you changed?</p>
          <Start>Take a copy</Start>
        </Ring>
        <div>
          <Wait rounds={rounds.data} />
          <Link className="tx" to={`/round/${EXAMPLE}`}>
            See a recorded test
          </Link>
        </div>
        <SettingUp />
      </section>
      <div className="sheets">
        {rounds.data && <Score rounds={rounds.data} />}
        <section className="sheet" id="more">
          <h2>Thirteen longer trials</h2>
          <p>Each sends in three traders: one where nothing is wrong, one with only a limit, and one with Halley.</p>
          {state.error && <Trouble>{state.error}</Trouble>}
          {list.error && <Trouble again={list.again}>{list.error}</Trouble>}
          {!list.data && !list.error && <Waiting>Getting the list</Waiting>}
          <ul className="rows">
            {list.data?.slice(0, all ? undefined : 3).map(s => {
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
                    {state.busy === s.id ? 'Starting' : s.id === 'real-swap' ? 'Run it' : 'Break it'}
                  </button>
                </li>
              )
            })}
          </ul>
          {!all && list.data && list.data.length > 3 && (
            <div className="go">
              <button className="b two small" onClick={() => setAll(true)}>
                Show all {list.data.length}
              </button>
            </div>
          )}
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
  ['careless', 'With a limit only'],
  ['halley', 'With Halley'],
]
/** The real loss again: nothing is broken in it, so its three traders are others. */
const REAL: [Arm, string][] = [
  ['careless', 'As it happened'],
  ['halley', 'With Halley'],
  ['control', 'One euro only'],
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
  const last = e?.timeline.findLast(m => m.what === 'fault' || m.what === 'restore')
  const broken = !finished && last?.what === 'fault'
  const newest = e?.timeline.at(-1)
  return (
    <main className="page">
      <section className="lead">
        <div>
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
            <>
              <div aria-live="polite">
                <h1 className="longer">{broken ? <span className="alarm">It is broken now.</span> : (info?.title ?? 'Breaking it.')}</h1>
                <p className="fact">{newest ? `${newest.text}.` : 'Waiting for its turn.'}</p>
              </div>
              <p className="hint">
                {howLong((now - Date.parse(e.createdAt)) / 1000)} so far{info ? `, of about ${howLong(info.seconds)}` : ''}
              </p>
            </>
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
    {
      'as expected': e.scenario === 'real-swap' ? 'Halley refused it.' : 'Halley held.',
      'not as expected': 'Halley did not hold.',
      'could not finish': 'It could not finish.',
    }[r.state as string] ?? 'Finished.'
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
          {e.scenario === 'real-swap' ? 'Now break one yourself' : 'Break something else'}
        </Link>
      </div>
    </div>
  )
}

const Shown = ({ report: r }: { report: ExperimentReport }) => (
  <section className="sheet">
    <h2>What each trader got</h2>
    <div className="three">
      {(r.scenario === 'real-swap' ? REAL : ARMS)
        .filter(([a]) => r.outcome[a])
        .map(([a, name]) => (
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
