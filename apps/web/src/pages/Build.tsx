import { useState } from 'react'
import type { Addresses } from '@orbit/sdk'
import { halley, useLoad } from '../lib/api.ts'
import { Link } from 'react-router'
import { explorer, short } from '../lib/format.ts'
import { EXAMPLE, ORBIT } from '../words.ts'
import { Trouble, Tx, Waiting } from '../parts/States.tsx'

const TRY: [what: string, about: string, to: string, say: string][] = [
  [
    'A pool paid 25% less',
    'In this recorded test, the pool quoted 99.40 test dollars and delivered 74.55. See what the guard did.',
    `/round/${EXAMPLE}`,
    'See the result',
  ],
  [
    'Break it in secret',
    'Your browser makes the key and signs the change. Halley has to say what you broke, and where.',
    '/break',
    'Break it',
  ],
  [
    'The Full Orbit',
    "One dollar through Stellar's exchange, Soroswap, Blend and Circle's bridge to Arc, and home. Eight more trials fly beside it.",
    '/fly',
    'Follow it',
  ],
  [
    'Check a receipt',
    'Your browser checks every signature, file and transaction. Change one digit, and it notices.',
    `/receipt/${ORBIT}`,
    'Check it',
  ],
  ['Three real incidents', "February, August and December of 2026, played back from Stellar's own records.", '/incidents', 'Play them'],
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
  ['go', 'With the place, the path and the least to accept. It holds for one minute, and it is a quote, not a promise.'],
  ['wait', 'Not this much, or not now. It says why.'],
  ['cannot tell', 'We could not find out. Never take it for a yes.'],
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
          <h1>Let your app ask first.</h1>
          <p>Get a live quote on mainnet, or try the guard on testnet.</p>
          <div className="go">
            <a className="b" href="#link">
              Ask with a link
            </a>
            <a className="b two" href="#contract">
              Ask from a contract
            </a>
            <a className="b two" href="#app">
              Ask from an app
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
          <p>Start with the recorded test or run your own. You won’t need a wallet.</p>
          <ul className="rows">
            {TRY.map(([what, about, to, say]) => (
              <li key={to}>
                <div>
                  <h3>{what}</h3>
                  <p>{about}</p>
                </div>
                <Link className="b two" to={to}>
                  {say}
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="sheet" id="link">
          <h2>With a link</h2>
          <p>May 1,000 USDC go out as EURC, on the real Stellar network, right now? Change the coins and the amount to yours.</p>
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
            By default, Halley looks for a quote no more than 0.5% below the reference price. Set your own limit with{' '}
            <code>&maxLoss=0.2</code>. Your payment still needs to enforce the minimum.
          </p>
          <div className="go">
            <a className="b two" href={SEND} target="_blank" rel="noreferrer">
              Open it
            </a>
          </div>
        </section>
        <section className="sheet" id="contract">
          <h2>From a contract</h2>
          <p>
            On our test network, a contract asks one thing before it trades: did the dollar come home? This is what our own treasury does.
            When the dollar was stuck, it stopped opening trades by itself, and withdrawals kept working.
          </p>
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
          <p className="hint">All on Stellar's test network. The money here is test money.</p>
        </section>
        <section className="sheet" id="app">
          <h2>From an app</h2>
          <p>No key and no account. Reading is free, also for a page on another website.</p>
          <Code text={CURL} name="Terminal" />
          <p>Or install our small client. It needs no other library, and takes silence and old answers for a no.</p>
          <Code text={INSTALL} name="Terminal" />
          <Code text={CLIENT} name="TypeScript" />
          <h3>Hear about it</h3>
          <p>Give us an address, and we send it a word to repeat. After that it hears when something stops, and when it is over.</p>
          <Code text={ALERT} name="TypeScript" />
          {lab.data && (
            <p className="hint">
              Our public key: <span className="long">{lab.data.evidenceKey}</span>
            </p>
          )}
        </section>
        <section className="sheet">
          <h2>Everything it answers</h2>
          <p>
            Programs can also pay for a signed report with x402, or keep a running tab with MPP, in test USDC. Look at{' '}
            <a className="tx" href="/v1/paid">
              /v1/paid
            </a>{' '}
            for prices.
          </p>
          {error && <Trouble again={again}>We could not get the list just now.</Trouble>}
          {!data && !error && <Waiting>Getting the list</Waiting>}
          <dl className="calls">
            {data?.map(c => (
              <div key={c.way + c.path}>
                <dt>
                  <b>{c.way}</b> {c.path}
                </dt>
                <dd>{c.summary}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </main>
  )
}

function Code({ text, name }: { text: string; name: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2_000)
    } catch {
      // Without permission to copy, the words can still be selected.
    }
  }
  return (
    <figure className="code">
      <figcaption>
        {name}
        <button className="b two small" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </figcaption>
      <pre className="scrolls" tabIndex={0}>
        <code>{text}</code>
      </pre>
    </figure>
  )
}
