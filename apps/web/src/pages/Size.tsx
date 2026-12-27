import type { CapacityReport, MaySend } from '@orbit/sdk'
import { type FormEvent, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { halley, plainly, sentence, useNow, useStatus } from '../lib/api.ts'
import { ago, brief, coins, percent } from '../lib/format.ts'
import { amountIn, atomsOf, quote, useAnswer } from '../lib/ask.ts'
import { fit, lossOf, mostOf, roomiest, standing } from '../lib/limits.ts'
import { SettingUp, Trouble, Waiting } from '../parts/States.tsx'
import { Big, Verdict } from '../parts/Verdict.tsx'
import savedQuote from '../../../../evidence/mainnet/2026-12-26-send-go.json'
import { comparison } from '../lib/comparison.ts'
import { Mirror } from './Mirror.tsx'

type Net = 'testnet' | 'mainnet'
const COINS: Record<Net, string[]> = { testnet: ['ODUSD', 'ODEUR'], mainnet: ['USDC', 'EURC', 'XLM'] }
const NAMES: Record<string, string> = { ODUSD: 'test dollars', ODEUR: 'test euros' }
const nameOf = (coin: string) => NAMES[coin] ?? coin
/** How often the page looks at the clock. */
const EVERY = 5_000
export default function Size() {
  const [params, setParams] = useSearchParams()
  const net: Net = params.get('on') === 'testnet' ? 'testnet' : 'mainnet'
  const pick = (name: string, other: string) => (COINS[net].includes(params.get(name) ?? '') ? params.get(name)! : other)
  const from = pick('from', COINS[net][0]!)
  const to = pick('to', COINS[net].find(c => c !== from)!)
  const [text, setText] = useState(() => amountIn(params.get('amount') ?? '') ?? '1,000')
  const amount = amountIn(text)
  // Our test pools use the usual limit. For the real network, the payer's own limit counts, in everything on this page.
  const maxLoss = lossOf(params.get('maxLoss'))
  const sizes = useAnswer(halley.capacity)
  const send = useAnswer(quote)
  const saved = sizes.answer
  const real = net === 'mainnet'
  const asking = real ? send.asking : sizes.asking
  const report = saved?.report.from === from && saved.report.to === to && saved.report.network === net ? saved.report : null
  const now = useNow(true, EVERY)
  // The page looks at the clock every few seconds, so a "go" ends a little early and never late.
  const may = real && amount && !send.asking ? standing(send.answer, { from, to, amount, maxLoss }, now + EVERY) : null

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
  useEffect(() => void (notYet || ask(amount ?? '1000')), [first, notYet])

  const atoms = amount ? atomsOf(amount) : 0n
  const seen = report && amount ? fit(report, atoms) : null

  const limit = params.get('maxLoss')
  const change = (next: Record<string, string>) =>
    setParams({ on: net, from, to, ...next, ...(limit ? { maxLoss: limit } : {}) }, { replace: true })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (amount) void ask(amount)
  }
  return (
    <main className="page">
      <section className="pay">
        <h1>{real ? 'Can I send this now?' : 'How much can go?'}</h1>
        <form className="ask" onSubmit={submit}>
          <label className="money">
            <span className="unseen">Amount</span>
            <input inputMode="decimal" autoComplete="off" value={text} aria-invalid={!amount} onChange={e => setText(e.target.value)} />
          </label>
          <select aria-label="From" value={from} onChange={e => change({ from: e.target.value, to: e.target.value === to ? from : to })}>
            {COINS[net].map(c => (
              <option key={c} value={c}>
                {nameOf(c)}
              </option>
            ))}
          </select>
          <select aria-label="To" value={to} onChange={e => change({ to: e.target.value, from: e.target.value === from ? to : from })}>
            {COINS[net].map(c => (
              <option key={c} value={c}>
                to {nameOf(c)}
              </option>
            ))}
          </select>
          <button className="b" disabled={!amount || asking || notYet}>
            Ask
          </button>
        </form>
        {notYet ? (
          <SettingUp />
        ) : real ? (
          <Verdict said={send.answer} may={may} now={now} atoms={atoms} asking={send.asking} error={send.error} />
        ) : (
          <Fits report={report} seen={seen} atoms={atoms} asking={sizes.asking} error={sizes.error} />
        )}
        <div className="switch" role="group" aria-label="Which network">
          {(['mainnet', 'testnet'] as const).map(n => (
            <button key={n} aria-pressed={net === n} onClick={() => setParams({ on: n }, { replace: true })}>
              {n === 'testnet' ? 'Our test pools' : 'The real network'}
            </button>
          ))}
        </div>
        {real && <p className="hint">We only look. No real money moves.</p>}
      </section>
      <div className="sheets">
        {real && may && may !== 'cannot tell' && send.answer && send.answer.places.length > 0 ? (
          <section className="sheet" key={send.answer.at}>
            <h2>What each place quoted</h2>
            <p>
              For {coins(atoms)} {from} on Stellar mainnet.{' '}
              {may === 'too old'
                ? 'These quotes have expired. Ask again for new ones.'
                : `Your limit is ${maxLoss}% below the reference price.`}
            </p>
            <Quotes answer={send.answer} />
            {/* This answer takes longer. Its line is here from the start, so that nothing moves under a reader when it arrives. */}
            <details>
              <summary>The most each place takes</summary>
              {report && saved && !sizes.asking && report.question.amount === String(atoms) ? (
                <Places report={report} id={saved.id} atoms={atoms} now={now} from={from} to={to} />
              ) : sizes.error ? (
                <Trouble>{sizes.error}</Trouble>
              ) : (
                <Waiting>Asking each place about bigger amounts</Waiting>
              )}
            </details>
          </section>
        ) : real && (send.error || may === 'cannot tell') ? (
          <section className="sheet">
            <h2>Want to see an example?</h2>
            <details>
              <summary>1,000 USDC to EURC on 26 December 2026</summary>
              <p>These mainnet quotes have expired. We saved them to show what one payout looked like. No money moved.</p>
              <Quotes answer={savedQuote.answer} />
            </details>
          </section>
        ) : null}
        {!real && report && saved && (
          <section className="sheet">
            <h2>
              Every way from {nameOf(from)} to {nameOf(to)}
            </h2>
            <Places report={report} id={saved.id} atoms={atoms} now={now} from={from} to={to} />
          </section>
        )}
        <Mirror />
      </div>
    </main>
  )
}

/** What our own test pools take, from an answer we already hold. */
function Fits({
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
  const trouble = error && <Trouble>{error}</Trouble>
  if (asking && !report)
    return (
      <Big word="Asking" kind="quiet">
        <p>Each place is asked with bigger and bigger amounts.</p>
      </Big>
    )
  if (!report || !seen)
    return (
      <Big word={error ? 'No answer.' : 'How much?'} kind="quiet">
        {trouble || <p>Type an amount first.</p>}
      </Big>
    )
  const [most, best] = [roomiest(report), seen.through]
  if (seen.answer === 'fits' || seen.answer === 'between')
    return (
      <Big word="It fits." kind="go">
        <p>
          {brief(best!.name)} takes {coins(atoms)}.
          {best!.firstFailing ? ` Its limit is ${coins(best!.largestPassing!, 2)}.` : ' We found no limit in what we tried.'}
        </p>
        {seen.answer === 'between' && <small>We tried amounts on both sides of this one, not this one itself. Ask to try it.</small>}
        {trouble}
      </Big>
    )
  if (seen.answer === 'does not fit') {
    const above = most?.limitedBy?.why ?? report.candidates[0]?.limitedBy?.why
    return (
      <Big word="Too much." kind="wait">
        <p>
          {most
            ? `The most that can go is ${coins(most.largestPassing!, 2)}, through ${brief(most.name)}.`
            : 'Nothing can go this way right now.'}
        </p>
        {above && <small>{sentence(`above that, ${above}`)}</small>}
        {trouble}
      </Big>
    )
  }
  const why = report.candidates.flatMap(c => [c.limitedBy?.why, c.asked?.why]).find(Boolean) ?? report.problems[0]
  return (
    <Big word="Cannot tell." kind="quiet">
      <p>{sentence(why ?? 'some answers were missing')}</p>
      <small>That is about what we could find out. It does not mean the money would be lost.</small>
      {trouble}
    </Big>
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
    <>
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
    </>
  )
}

function Quotes({
  answer,
}: {
  answer: { places: Pick<MaySend['places'][number], 'name' | 'arrives' | 'why'>[]; question: { to: string } }
}) {
  const { to } = answer.question
  const { rows, spread } = comparison(answer.places)
  return (
    <>
      <ul className="rows">
        {rows.map(row => (
          <li key={row.name}>
            <div>
              <h3>{row.name}</h3>
              {row.why && <p>{row.why}</p>}
            </div>
            <strong>{row.amount === null ? 'No quote' : `${coins(row.amount)} ${to}`}</strong>
          </li>
        ))}
      </ul>
      {spread !== null && (
        <p>
          The highest and lowest quotes differ by {coins(spread)} {to}.
        </p>
      )}
    </>
  )
}
