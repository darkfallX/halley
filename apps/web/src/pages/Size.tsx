import type { CapacityReport, MaySend } from '@orbit/sdk'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { halley, plainly, sentence, useNow, useStatus } from '../lib/api.ts'
import { ago, brief, coins, percent } from '../lib/format.ts'
import { coinSize, fit, lossOf, mostOf, ringOf, roomiest, standing } from '../lib/limits.ts'
import { SettingUp, Trouble, Waiting } from '../parts/States.tsx'
import { useSky } from '../sky/Sky.tsx'
import { Mirror } from './Mirror.tsx'

type Net = 'testnet' | 'mainnet'
const COINS: Record<Net, string[]> = { testnet: ['ODUSD', 'ODEUR'], mainnet: ['USDC', 'EURC', 'XLM'] }
const NAMES: Record<string, string> = { ODUSD: 'test dollars', ODEUR: 'test euros' }
const nameOf = (coin: string) => NAMES[coin] ?? coin
/** How often the page looks at the clock. */
const EVERY = 5_000
const AMOUNT = /^\d{1,7}(\.\d{1,7})?$/
const atomsOf = (text: string) => {
  const [whole, rest = ''] = text.split('.')
  return BigInt(whole!) * 10_000_000n + BigInt(rest.padEnd(7, '0'))
}

export default function Size() {
  const [params, setParams] = useSearchParams()
  const net: Net = params.get('on') === 'mainnet' ? 'mainnet' : 'testnet'
  const pick = (name: string, other: string) => (COINS[net].includes(params.get(name) ?? '') ? params.get(name)! : other)
  const from = pick('from', COINS[net][0]!)
  const to = pick('to', COINS[net].find(c => c !== from)!)
  const [amount, setAmount] = useState(() => (AMOUNT.test(params.get('amount') ?? '') ? params.get('amount')! : '2500'))
  // Our test pools use the usual limit. For the real network, the payer's own limit counts, in everything on this page.
  const maxLoss = lossOf(params.get('maxLoss'))
  const sizes = useAnswer(halley.capacity)
  const send = useAnswer(halley.maySend)
  const saved = sizes.answer
  const real = net === 'mainnet'
  const asking = real ? send.asking : sizes.asking
  const lead = useRef<HTMLDivElement>(null)
  const good = AMOUNT.test(amount) && Number(amount) > 0
  const report = saved?.report.from === from && saved.report.to === to && saved.report.network === net ? saved.report : null
  const now = useNow(true, EVERY)
  // The page looks at the clock every few seconds, so a "go" ends a little early and never late.
  const may = real && good && !send.asking ? standing(send.answer, { from, to, amount, maxLoss }, now + EVERY) : null

  // Ask once by ourselves, so that nobody arrives at an empty page.
  const first = `${net} ${from} ${to} ${maxLoss}`
  // Our test pools have no answer while a new copy is still making them.
  const { data: status } = useStatus()
  const notYet = net === 'testnet' && !!status?.settingUp
  const ask = async (amount: string) => {
    if (!real) return sizes.ask({ network: net, from, to, amount })
    // The quick answer first. How much can go at most takes many more questions.
    if (await send.ask({ from, to, amount, maxLoss: String(maxLoss) }))
      await sizes.ask({ network: net, from, to, amount, maxLossBps: Math.round(maxLoss * 100) })
  }
  useEffect(() => void (notYet || ask(good ? amount : '2500')), [first, notYet])

  const atoms = good ? atomsOf(amount) : 0n
  const seen = report && good ? fit(report, atoms) : null
  const most = report ? roomiest(report) : null
  const ring = ringOf(real, may, seen)
  useSky({
    route: 'size',
    aim: () => (ring === 'through' ? 1 : 0),
    names: [most ? [`${coins(most.largestPassing!, 0)} at most`] : undefined],
    blocked: ring === 'stopped',
    coin: coinSize(atoms, most ? BigInt(most.largestPassing!) : null),
    words: () => lead.current,
  })

  const limit = params.get('maxLoss')
  const change = (next: Record<string, string>) =>
    setParams({ on: net, from, to, ...next, ...(limit ? { maxLoss: limit } : {}) }, { replace: true })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (good) void ask(amount)
  }
  return (
    <main className="page">
      <section className="lead">
        <div ref={lead}>
          {notYet ? (
            <>
              <h1>How much can go?</h1>
              <SettingUp />
            </>
          ) : real ? (
            <Now said={send.answer} may={may} now={now} atoms={atoms} asking={send.asking} error={send.error} />
          ) : (
            <Answer report={report} seen={seen} atoms={atoms} asking={sizes.asking} error={sizes.error} />
          )}
          <form className="ask" onSubmit={submit}>
            <label>
              <span>Amount</span>
              <input
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                aria-invalid={!good}
                onChange={e => setAmount(e.target.value.trim())}
              />
            </label>
            <label>
              <span>From</span>
              <select value={from} onChange={e => change({ from: e.target.value, to: e.target.value === to ? from : to })}>
                {COINS[net].map(c => (
                  <option key={c} value={c}>
                    {nameOf(c)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>To</span>
              <select value={to} onChange={e => change({ to: e.target.value, from: e.target.value === from ? to : from })}>
                {COINS[net].map(c => (
                  <option key={c} value={c}>
                    {nameOf(c)}
                  </option>
                ))}
              </select>
            </label>
            <button className="b" disabled={!good || asking || notYet}>
              {asking ? 'Asking' : 'Ask again'}
            </button>
          </form>
          <input
            className="slide"
            type="range"
            min="0"
            max="6"
            step="0.01"
            aria-label="Amount, from 1 to 1,000,000"
            aria-valuetext={amount}
            value={good ? Math.log10(Math.max(1, Number(amount))) : 0}
            onChange={e => setAmount(round(10 ** Number(e.target.value)))}
          />
          <div className="switch" role="group" aria-label="Which network">
            {(['testnet', 'mainnet'] as const).map(n => (
              <button key={n} aria-pressed={net === n} onClick={() => setParams({ on: n }, { replace: true })}>
                {n === 'testnet' ? 'Our test pools' : 'The real network'}
              </button>
            ))}
          </div>
          {net === 'mainnet' && <p className="hint">We only look. No real money moves.</p>}
        </div>
      </section>
      <div className="sheets">
        {report && saved && <Places report={report} id={saved.id} atoms={atoms} now={now} from={from} to={to} />}
        <Mirror />
      </div>
    </main>
  )
}
/** Two leading digits are plenty while sliding. */
const round = (n: number) => String(Math.round(Number(n.toPrecision(2))))

/** Asks, and forgets an answer that comes after a newer question. */
function useAnswer<Question, T>(get: (question: Question) => Promise<T>) {
  const [state, setState] = useState<{ answer: T | null; asking: boolean; error: string | null }>({
    answer: null,
    asking: false,
    error: null,
  })
  const newest = useRef(0)
  /** Says whether this was still the newest question when its answer came. */
  const ask = async (question: Question) => {
    const turn = ++newest.current
    setState(old => ({ ...old, asking: true, error: null }))
    const next = await get(question).then(
      answer => ({ answer, asking: false, error: null }),
      error => ({ asking: false, error: plainly(error) }),
    )
    if (turn !== newest.current) return false
    setState(old => ({ ...old, ...next }))
    return true
  }
  return { ...state, ask }
}

/** The one question before a payment, answered for the real network. It never guesses about an amount that nobody asked about. */
function Now({
  said,
  may,
  now,
  atoms,
  asking,
  error,
}: {
  said: MaySend | null
  may: ReturnType<typeof standing>
  now: number
  atoms: bigint
  asking: boolean
  error: string | null
}) {
  if (!said || !may)
    return (
      <>
        <h1>{said && !asking && atoms ? 'Ask again.' : 'Can it go now?'}</h1>
        {asking ? (
          <Waiting>Asking every place for exactly this amount</Waiting>
        ) : error ? (
          <Trouble>{error}</Trouble>
        ) : !atoms ? (
          <p>Type an amount.</p>
        ) : (
          <p className="fact">We have not asked about {coins(atoms)} yet.</p>
        )}
      </>
    )
  const asked = ago(said.at, now)
  const { to } = said.question
  return (
    <div aria-live="polite">
      <h1>{{ go: 'Go.', wait: 'Wait.', 'cannot tell': 'We cannot tell.', 'too old': 'Ask again.' }[may]}</h1>
      {may === 'go' && (
        <>
          <p className="fact">
            Through {said.place}. Accept no less than {coins(atomsOf(said.atLeast!))} {to}.
          </p>
          <p>
            About {coins(atomsOf(said.arrives!), 2)} {to} arrives. That is a quote from {asked}, not a promise.
          </p>
        </>
      )}
      {may === 'too old' && (
        <>
          <p className="fact">The answer was go, but that only holds for a minute.</p>
          <p>Asked {asked}.</p>
        </>
      )}
      {(may === 'wait' || may === 'cannot tell') && (
        <>
          <p className="fact">{said.why}</p>
          <p>
            Asked {asked}.{may === 'cannot tell' && ' That is about what we could find out. It does not mean the money would be lost.'}
          </p>
        </>
      )}
      {error && <Trouble>{error}</Trouble>}
    </div>
  )
}

function Answer({
  report,
  seen,
  atoms,
  asking,
  error,
}: {
  report: CapacityReport | null
  seen: ReturnType<typeof fit> | null
  atoms: bigint
  asking: boolean
  error: string | null
}) {
  const amount = coins(atoms)
  if (error && !report)
    return (
      <>
        <h1>How much can go?</h1>
        <Trouble>{error}</Trouble>
      </>
    )
  if (!report || !seen)
    return (
      <>
        <h1>How much can go?</h1>
        {asking ? <Waiting>Asking each place, with bigger and bigger amounts</Waiting> : <p>Type an amount.</p>}
      </>
    )
  const most = roomiest(report)
  const best = seen.through
  if (seen.answer === 'fits' || seen.answer === 'between')
    return (
      <div aria-live="polite">
        <h1>{amount} fits.</h1>
        <p className="fact">
          {brief(best!.name)} takes it.
          {best!.firstFailing ? ` Its limit is ${coins(best!.largestPassing!, 2)}.` : ' We found no limit in what we tried.'}
        </p>
        {seen.answer === 'between' && <p>We tried amounts on both sides of this one, not this one itself. Ask again to try it.</p>}
        {error && <Trouble>{error}</Trouble>}
      </div>
    )
  if (seen.answer === 'does not fit')
    return (
      <div aria-live="polite">
        <h1>{amount} is too much.</h1>
        <p className="fact">
          {most
            ? `The most that can go is ${coins(most.largestPassing!, 2)}, through ${brief(most.name)}.`
            : 'Nothing can go this way right now.'}
        </p>
        {report.candidates[0]?.limitedBy?.why && (
          <p>{sentence(`above that, ${most?.limitedBy?.why ?? report.candidates[0].limitedBy.why}`)}</p>
        )}
        {error && <Trouble>{error}</Trouble>}
      </div>
    )
  const why = report.candidates.flatMap(c => [c.limitedBy?.why, c.asked?.why]).find(Boolean) ?? report.problems[0]
  return (
    <div aria-live="polite">
      <h1>We cannot tell.</h1>
      <p className="fact">{sentence(why ?? 'some answers were missing')}</p>
      <p>That is about what we could find out. It does not mean the money would be lost.</p>
      {error && <Trouble>{error}</Trouble>}
    </div>
  )
}

function most(c: CapacityReport['candidates'][number]) {
  const atoms = mostOf(c)
  return atoms === 'nothing' ? 'Nothing' : atoms === 'cannot tell' ? 'Cannot tell' : coins(atoms, 2)
}
const SURE = { exact: 'to the last digit', sampled: 'we tried amounts on both sides', incomplete: 'some answers were missing' }
function Places({
  report,
  id,
  atoms,
  now,
  from,
  to,
}: {
  report: CapacityReport
  id: string
  atoms: bigint
  now: number
  from: string
  to: string
}) {
  const go = useNavigate()
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  const asked = report.question.amount
  const rebuild = async (first?: string) => {
    setState({ busy: true, error: null })
    try {
      const { id: plan } = await halley.startPlan({ capacity: id, ...(first ? { first } : {}) })
      go(`/plan/${plan}`)
    } catch (error) {
      setState({ busy: false, error: plainly(error) })
    }
  }
  return (
    <section className="sheet">
      <h2>
        Every way from {nameOf(from)} to {nameOf(to)}
      </h2>
      <p>
        {NAMES[from] ? `These are our own coins, called ${from} and ${to} on Stellar. ` : ''}Asked {ago(report.at, now)}. We allow a loss of{' '}
        {percent(report.limits.stopLossBps)} at most.
      </p>
      <div className="scrolls">
        <table>
          <thead>
            <tr>
              <th>Place</th>
              <th>The most it takes</th>
              <th>What happens above that</th>
              <th>How sure</th>
              {asked && <th>{coins(asked)} now</th>}
            </tr>
          </thead>
          <tbody>
            {report.candidates.map(c => (
              <tr key={c.id}>
                <th scope="row">{c.name}</th>
                <td data-of="The most it takes">
                  <b>{most(c)}</b>
                </td>
                <td data-of="Above that">
                  {c.firstFailing
                    ? sentence(c.limitedBy?.why ?? 'it is refused')
                    : c.largestPassing
                      ? 'No limit in what we tried.'
                      : sentence(c.limitedBy?.why ?? 'we could not find out')}
                </td>
                <td data-of="How sure">{SURE[c.certainty]}</td>
                {asked && (
                  <td data-of={`${coins(asked)} now`}>
                    {c.asked?.returned && c.asked.verdict === 'pass'
                      ? `${coins(c.asked.returned, 4)} arrives`
                      : c.asked?.verdict === 'fail'
                        ? 'Too much'
                        : 'Cannot tell'}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {asked && report.candidates.some(c => c.asked?.verdict !== 'unknown') && (
        <div className="next">
          <div>
            <h3>Try {coins(asked)} for real, on test pools</h3>
            <p>
              We build test pools that pay exactly what these places offered. Our guard checks each one, you approve one, and only that one
              is traded.
            </p>
          </div>
          <button className="b" disabled={state.busy} onClick={() => rebuild()}>
            {state.busy ? 'Building' : 'Build the pools'}
          </button>
        </div>
      )}
      {asked && BigInt(asked) !== atoms && <p className="hint">These answers are for {coins(asked)}. Ask again to try the amount above.</p>}
      {state.error && <Trouble>{state.error}</Trouble>}
    </section>
  )
}
