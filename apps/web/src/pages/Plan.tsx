import type { Offer, Plan as PlanData } from '@orbit/sdk'
import { useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { halley, plainly, sentence, useLoad, useNow } from '../lib/api.ts'
import { brief, coins } from '../lib/format.ts'
import { NotHere, Trouble, Waiting } from '../parts/States.tsx'
import { Timeline } from '../parts/Timeline.tsx'
import { useSky } from '../sky/Sky.tsx'

const over = (p: PlanData | null) => !!p && ['as expected', 'not as expected', 'could not finish'].includes(p.state)

/** Your own amount on test pools: the guard answers, you approve one place, and only that one is traded. */
export default function Plan() {
  const { id = '' } = useParams()
  const [finished, setFinished] = useState(false)
  const load = useLoad(
    async () => {
      const p = await halley.plan(id)
      setFinished(over(p))
      return p
    },
    finished ? null : 1_500,
    id,
  )
  const { data: plan, error, again } = load
  const [doing, setDoing] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null })
  const lead = useRef<HTMLDivElement>(null)
  const chosen = plan?.offers.find(o => o.place === (plan.approval?.place ?? plan.report?.plan?.choice?.place))
  const traded = over(plan) && !!chosen
  useSky({
    route: 'size',
    aim: () => (traded ? 1 : 0),
    names: [[brief(chosen?.name ?? '')]],
    coin: 1.2,
    blocked: false,
    words: () => lead.current,
  })

  const act = async (what: string, work: () => Promise<unknown>) => {
    setDoing({ busy: what, error: null })
    try {
      await work()
      setDoing({ busy: null, error: null })
    } catch (e) {
      setDoing({ busy: null, error: plainly(e) })
    }
    again()
  }
  return (
    <main className="page">
      <section className="lead">
        <div ref={lead}>
          {error && !plan ? (
            <NotHere of={load} what="plan">
              <Link className="b" to="/size">
                Make a new one
              </Link>
            </NotHere>
          ) : !plan ? (
            <>
              <h1>Your plan.</h1>
              <Waiting>Looking for it</Waiting>
            </>
          ) : (
            <Head plan={plan} chosen={chosen} act={act} busy={doing.busy} />
          )}
          {doing.error && <Trouble>{doing.error}</Trouble>}
        </div>
      </section>
      {plan && (
        <div className="sheets">
          {plan.offers.length > 0 && <Offers plan={plan} act={act} busy={doing.busy} />}
          <section className="sheet">
            <h2>Where this comes from</h2>
            <p>{plan.terms.title}.</p>
            <ul className="notes">
              {[...plan.terms.places.map(p => `${p.name} stands for: ${p.standsFor}`), ...(plan.report?.limits ?? plan.terms.notes)].map(
                n => (
                  <li key={n}>{sentence(n)}</li>
                ),
              )}
            </ul>
          </section>
          {plan.timeline.length > 0 && (
            <section className="sheet">
              <h2>What happened</h2>
              <Timeline moments={plan.timeline} live={!over(plan)} />
            </section>
          )}
        </div>
      )}
    </main>
  )
}

type Act = (what: string, work: () => Promise<unknown>) => void
const buys = (p: PlanData) => (p.terms.sells === 'ODUSD' ? 'ODEUR' : 'ODUSD')

function Head({ plan, chosen, act, busy }: { plan: PlanData; chosen: Offer | undefined; act: Act; busy: string | null }) {
  const now = useNow(!!plan.approval && !over(plan))
  const left = plan.approval ? Math.round((Date.parse(plan.approval.expires) - now) / 1000) : 0
  const amount = `${coins(plan.terms.amount)} ${plan.terms.sells}`
  if (over(plan)) {
    const got = plan.report?.checks.findLast(c => c.what.endsWith('amount received'))?.found
    const first = plan.offers.find(o => o.place === plan.terms.first)
    if (!chosen || !got)
      return (
        <>
          <h1>{plan.state === 'could not finish' ? 'It could not finish.' : 'Nothing was traded.'}</h1>
          <p>{sentence(plan.report?.problem ?? plan.report?.outcome.halley ?? 'no place was approved in time')}</p>
        </>
      )
    return (
      <div aria-live="polite">
        <h1>{coins(BigInt(chosen.receives), 4)} arrived.</h1>
        <p className="fact">
          {amount} went through {brief(chosen.name)}, as you approved.
        </p>
        {first && first.place !== chosen.place && (
          <p>
            {brief(first.name)} would have paid {coins(first.receives, 4)}
            {first.code ? ', and our guard refused it' : ''}.
          </p>
        )}
        <div className="go">
          <Link className="b" to={`/receipt/${plan.id}`}>
            See the receipt
          </Link>
          <Link className="b two" to="/size">
            Try another
          </Link>
        </div>
      </div>
    )
  }
  if (plan.approval && left > 0)
    return (
      <>
        <h1>You approved {brief(chosen?.name ?? 'one')}.</h1>
        <p className="fact">
          At least {coins(plan.approval.atLeast, 4)} {buys(plan)}, or the whole trade is undone.
        </p>
        <div className="go">
          <button
            className="b"
            disabled={busy !== null || plan.state === 'running'}
            onClick={() => act('trade', () => halley.executePlan(plan.id))}
          >
            {busy === 'trade' || plan.state === 'running' ? 'Trading' : 'Trade it now'}
          </button>
        </div>
        <p className="hint">Your approval runs out in {left} s.</p>
      </>
    )
  if (plan.offers.length)
    return (
      <>
        <h1>Which one?</h1>
        <p className="fact">
          Our guard has looked at{' '}
          {plan.offers.length === 1 ? 'the only place' : plan.offers.length === 2 ? 'both places' : `all ${plan.offers.length} places`}. Now
          you choose.
        </p>
        <div className="go">
          <a className="b" href="#offers">
            See what it said
          </a>
        </div>
      </>
    )
  const last = plan.timeline.at(-1)
  return (
    <>
      <h1>Building your pools.</h1>
      <p className="fact">{last ? `${last.text}.` : 'Waiting for its turn.'}</p>
      <p className="hint">About a minute, for {amount}.</p>
    </>
  )
}

function Offers({ plan, act, busy }: { plan: PlanData; act: Act; busy: string | null }) {
  const best = plan.offers
    .filter(o => o.code === 0)
    .reduce<Offer | null>((b, o) => (!b || BigInt(o.receives) > BigInt(b.receives) ? o : b), null)
  return (
    <section className="sheet" id="offers">
      <h2>What our guard says</h2>
      <p>Each answer is written on Stellar. The guard is asked once more just before the trade.</p>
      <ul className="rows">
        {plan.offers.map(o => (
          <li key={o.place} className={o.code ? 'refused' : ''}>
            <div>
              <h3>
                {o.name}
                {o === best && plan.offers.length > 1 && <span className="tag">pays the most</span>}
              </h3>
              <p>
                {o.code
                  ? sentence(o.why ?? 'refused')
                  : `Pays ${coins(o.receives, 4)} ${buys(plan)}. Never less than ${coins(o.atLeast ?? '0', 4)}.`}
              </p>
            </div>
            {o.code ? (
              <b className="alarm">Refused</b>
            ) : plan.state === 'your turn' && plan.approval?.place !== o.place ? (
              <button
                className={o === best ? 'b' : 'b two'}
                disabled={busy !== null}
                onClick={() => act(o.place, () => halley.approvePlan(plan, o.place))}
              >
                {busy === o.place ? 'Approving' : 'Approve'}
              </button>
            ) : (
              <b>{plan.approval?.place === o.place ? 'Approved' : 'Allowed'}</b>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
