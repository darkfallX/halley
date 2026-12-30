import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import { Check } from '../parts/Check.tsx'
import { Get } from '../parts/Get.tsx'
import { Last } from '../parts/Last.tsx'
import { Hand } from '../parts/Hand.tsx'
import { InPile, Pile } from '../parts/Pile.tsx'
import { Faults } from '../parts/Start.tsx'
import { AGAIN, HEADLINE, LEAD, ORBIT, PITCH, PROMISE, PROOF, THIRTY } from '../words.ts'

const JUDGES: [what: string, about: string, to: string][] = [
  ['Press Swap', 'Without Halley, then with it.', '/addon'],
  ['A real loss, run again', 'With test money.', `/break/${AGAIN}`],
  ['Play back February', PROOF.february, '/incidents'],
  ['Check a receipt', 'Change one digit, and it notices.', `/receipt/${ORBIT}`],
  ['Everything else', 'Contracts, code and every call.', '/build'],
]

export const Home = () => (
  <Pile>
    <section className="round-sheet gold promise">
      <h1>{HEADLINE}</h1>
      <p className="big">{LEAD}</p>
      <div className="go">
        <Link className="b" to="/addon">
          Try a swap
        </Link>
        <Link className="b two" to="/#get">
          Get the add-on
        </Link>
      </div>
      <Hand />
    </section>
    <InPile id="get">
      <Get />
    </InPile>
    <InPile id="check">
      <Check />
    </InPile>
    <InPile id="proof">
      <div>
        <h2>Our price came 12 seconds before the loss.</h2>
        <p className="big">{PROOF.before}</p>
        <div className="go">
          <Link className="b" to="/fix#euros">
            See the proof
          </Link>
        </div>
      </div>
      <div>
        <div className="thirty" aria-hidden="true">
          {Array.from({ length: 30 }, (_, i) => (
            <i
              key={i}
              style={{ '--n': i } as CSSProperties}
              className={i < THIRTY.stopped ? 'stopped' : i < THIRTY.stopped + THIRTY.missed ? 'missed' : undefined}
            />
          ))}
        </div>
        <p>{PROOF.thirty}</p>
        <ul className="legend">
          <li>
            <i className="stopped" />
            <span>
              <b>{THIRTY.stopped}</b> bad swaps stopped
            </span>
          </li>
          <li>
            <i className="missed" />
            <span>
              <b>{THIRTY.missed}</b> small ones missed
            </span>
          </li>
          <li>
            <i />
            <span>
              <b>{THIRTY.fair}</b> fair swaps went through
            </span>
          </li>
        </ul>
      </div>
    </InPile>
    <InPile id="break">
      <div>
        <h2>Break it in secret</h2>
        <p className="big">Change one thing in our test pools. Halley has to say what, and where.</p>
        <p>{PROOF.exam}</p>
        <div className="go">
          <Link className="b two" to="/break">
            More ways to break it
          </Link>
        </div>
      </div>
      <Faults />
    </InPile>
    <InPile id="build">
      <div>
        <h2>{PITCH}</h2>
        <p className="big">
          {PROMISE} It goes around day and night, with test money. {PROOF.day}
        </p>
        <div className="go">
          <Link className="b" to="/fly">
            Follow the dollar
          </Link>
          <a className="b two" href="https://github.com/darkfallX/halley" target="_blank" rel="noreferrer">
            Read the code
          </a>
        </div>
        <Last />
      </div>
      <div className="card">
        <h3>If you are judging</h3>
        <ul className="lines">
          {JUDGES.map(([what, about, to]) => (
            <li key={to}>
              <span>
                <b>{what}</b>
                <small>{about}</small>
              </span>
              <Link className="tx" to={to} aria-label={`${what}: open`}>
                Open
              </Link>
            </li>
          ))}
        </ul>
        <p className="hint">Test money only. The pools you can break are ours.</p>
      </div>
    </InPile>
  </Pile>
)
