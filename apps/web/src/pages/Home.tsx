import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import { Check } from '../parts/Check.tsx'
import { Get } from '../parts/Get.tsx'
import { Last } from '../parts/Last.tsx'
import { Hand } from '../parts/Hand.tsx'
import { InPile, Pile } from '../parts/Pile.tsx'
import { Faults } from '../parts/Start.tsx'
import { AGAIN, BEFORE, EXAM, HEADLINE, LEAD, ORBIT, PITCH, PROMISE, PROOF, THIRTY } from '../words.ts'

const JUDGES: [what: string, to: string, about?: string][] = [
  ['Try a swap', '/addon'],
  ['A real loss, run again', `/break/${AGAIN}`, 'Test money.'],
  ['Play back February', '/incidents', PROOF.february],
  ['Check a receipt', `/receipt/${ORBIT}`],
  ['For builders', '/build'],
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
        <h2>Our price came 12 seconds before the loss</h2>
        <dl className="moments">
          {BEFORE.map(({ at, what }) => (
            <div key={at}>
              <dt>{at}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <p className="hint">30 December, UTC</p>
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
        <p className="stayed">
          <b>
            {THIRTY.saved} of {THIRTY.of}
          </b>{' '}
          would have stayed.
        </p>
        <ul className="legend">
          <li>
            <i className="stopped" />
            <span>
              <b>{THIRTY.stopped}</b> losses stopped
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
        <p className="hint">{PROOF.thirty}</p>
      </div>
    </InPile>
    <InPile id="break">
      <div>
        <h2>Break it in secret</h2>
        <p className="big">Can Halley find what you broke?</p>
        <dl className="facts">
          <div>
            <dt>Right</dt>
            <dd>{EXAM.right}</dd>
          </div>
          <div>
            <dt>Wrong</dt>
            <dd>{EXAM.wrong}</dd>
          </div>
          <div>
            <dt>Never finished</dt>
            <dd>{EXAM.open}</dd>
          </div>
        </dl>
        <p className="hint">{EXAM.of} sealed trials</p>
        <div className="go">
          <Link className="b two" to="/break">
            More ways
          </Link>
        </div>
      </div>
      <Faults />
    </InPile>
    <InPile id="build">
      <div>
        <h2>{PITCH}</h2>
        <p className="big">{PROMISE}</p>
        <p>{PROOF.day}</p>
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
        <h3>Judging? Start here</h3>
        <ul className="lines">
          {JUDGES.map(([what, to, about]) => (
            <li key={to}>
              <span>
                <b>{what}</b>
                {about && <small>{about}</small>}
              </span>
              <Link className="tx" to={to} aria-label={`${what}: open`}>
                Open
              </Link>
            </li>
          ))}
        </ul>
        <p className="hint">Test money only.</p>
      </div>
    </InPile>
  </Pile>
)
