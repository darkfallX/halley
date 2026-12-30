import type { Addresses } from '@orbit/sdk'
import { halley, useLoad } from '../lib/api.ts'
import { Link } from 'react-router'
import { explorer, short } from '../lib/format.ts'
import { AGAIN, ORBIT } from '../words.ts'
import { Code } from '../parts/Code.tsx'
import { Trouble, Tx, Waiting } from '../parts/States.tsx'

const TRY: [what: string, to: string, say: string][] = [
  ['Swap with the add-on', '/addon', 'Press Swap'],
  ['A real $21.28 loss, run again', `/break/${AGAIN}`, 'See both'],
  ['Break it in secret', '/break', 'Break it'],
  ['Fix a swap before signing', '/fix', 'Fix one'],
  ['See what an account lost', '/account', 'Check one'],
  ["This week's real swaps", '/swaps', 'See them'],
  ['Try to forge a receipt', `/receipt/${ORBIT}`, 'Check it'],
]

const CONTRACT = `let lap = RegistryClient::new(&env, &registry)
    .latest(&symbol_short!("OUT"))
    .ok_or(Reason::NoObservation)?;

if env.ledger().sequence() > lap.expires_ledger {
    return Err(Reason::StaleObservation); // nobody has looked lately
}
if lap.health != Health::Returned {
    return Err(Reason::RouteUnhealthy); // the dollar did not come home
}`
const SEND = `${location.origin}/v1/send?from=USDC&to=EURC&amount=1000`
const ANSWERS = [
  ['go', 'Where, and the least to accept. A quote for one minute, not a promise.'],
  ['wait', 'Not this much, or not now, and why.'],
  ['cannot tell', 'Never take it for a yes.'],
]
const CURL = `curl ${location.origin}/v1/status`
const INSTALL = `npm install ${location.origin}/halley-sdk.tgz`
const CLIENT = `import { Halley, mayPay } from 'halley-sdk'

const halley = new Halley('${location.origin}')
const answer = await mayPay(halley, { from: 'USDC', to: 'EURC', amount: '1000' })

if (answer.pay) console.log(answer.place, answer.path, answer.atLeast, answer.contract)
else console.log('Not now.', answer.why)`
const ALERT = `await halley.subscribe('https://your.app/halley', 'mainnet')

// Every message is signed. Check it before you trust it.
const { message } = await readAlert(request.headers, body, KEY)`
const contracts = (a: Addresses) =>
  [
    ['The record of laps', a.registry],
    ['The rules', a.policy],
    ['The guard', a.guard],
    ['The treasury that refuses', a.treasury],
    ["An agent's spending limit", a.connected?.agentLimit],
  ].filter((c): c is [string, string] => !!c[1])

type Spec = { paths: Record<string, Record<string, { summary?: string }>> }
const spec = async () => {
  const answer = await fetch('/v1/openapi.json')
  if (!answer.ok) throw new Error('no answer')
  return Object.entries(((await answer.json()) as Spec).paths).flatMap(([path, ways]) =>
    Object.entries(ways).map(([way, { summary }]) => ({ path, way: way.toUpperCase(), summary: summary ?? '' })),
  )
}

export default function Build() {
  const { data, error, again } = useLoad(spec)
  const lab = useLoad(halley.addresses)
  return (
    <main className="page">
      <section className="lead">
        <div>
          <h1>Let your app ask first</h1>
          <p>A live quote from the real network, or the guard on the test network.</p>
          <div className="go">
            <a className="b" href="#link">
              With a link
            </a>
            <a className="b two" href="#contract">
              From a contract
            </a>
            <a className="b two" href="#app">
              From an app
            </a>
          </div>
          <a className="tx" href="#judges">
            Judging? Start here
          </a>
        </div>
      </section>
      <div className="sheets">
        <section className="sheet" id="judges">
          <h2>If you are judging</h2>
          <p>No wallet needed. Only test money moves.</p>
          <ul className="rows">
            {TRY.map(([what, to, say]) => (
              <li key={to}>
                <h3>{what}</h3>
                <Link className="b two" to={to}>
                  {say}
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="sheet" id="link">
          <h2>With a link</h2>
          <p>May 1,000 USDC go out as EURC right now, on the real network?</p>
          <Code text={SEND} name="Link" />
          <dl className="calls">
            {ANSWERS.map(([answer, means]) => (
              <div key={answer}>
                <dt>{answer}</dt>
                <dd>{means}</dd>
              </div>
            ))}
          </dl>
          <p>
            The limit is 0.5% below the real price, or yours: <code>&maxLoss=0.2</code>. Your payment must still carry the minimum.
          </p>
          <div className="go">
            <a className="b two" href={SEND} target="_blank" rel="noreferrer">
              Open it
            </a>
          </div>
        </section>
        <section className="sheet" id="contract">
          <h2>From a contract</h2>
          <p>Our own treasury asks this before each trade.</p>
          <Code text={CONTRACT} name="Rust" />
          {lab.error && <Trouble again={lab.again}>{lab.error}</Trouble>}
          {lab.data && (
            <ul className="ledger">
              {contracts(lab.data).map(([name, id]) => (
                <li key={id}>
                  <span>{name}</span>
                  <Tx href={explorer.contract(id)}>{short(id)}</Tx>
                </li>
              ))}
            </ul>
          )}
          <p className="hint">On Stellar's test network, with test money.</p>
        </section>
        <section className="sheet" id="app">
          <h2>From an app</h2>
          <p>No key and no account.</p>
          <Code text={CURL} name="Terminal" />
          <p>Or our small client. Silence and old answers count as a no.</p>
          <Code text={INSTALL} name="Terminal" />
          <Code text={CLIENT} name="TypeScript" />
          <h3>Hear about it</h3>
          <p>When something stops, and when it is over.</p>
          <Code text={ALERT} name="TypeScript" />
          {lab.data && (
            <p className="hint">
              Our public key: <span className="long">{lab.data.evidenceKey}</span>
            </p>
          )}
        </section>
        <section className="sheet">
          <h2>Everything it answers</h2>
          {error && <Trouble again={again}>No list just now.</Trouble>}
          {!data && !error && <Waiting>Getting the list</Waiting>}
          {data && (
            <details>
              <summary>
                All {data.length} calls <span>open the list</span>
              </summary>
              <p>Some are signed reports that a program can pay for in test USDC.</p>
              <dl className="calls">
                {data.map(c => (
                  <div key={c.way + c.path}>
                    <dt>
                      <b>{c.way}</b> {c.path}
                    </dt>
                    <dd>{c.summary}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </section>
      </div>
    </main>
  )
}
