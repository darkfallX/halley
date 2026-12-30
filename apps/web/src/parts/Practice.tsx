import { hideNotice, showNotice } from '@orbit/addon/notice'
import { type Said, watch } from '@orbit/addon/watch'
import { REAL_LOSS, swapInside } from '@orbit/sdk'
import { useEffect, useRef, useState } from 'react'
import { halley } from '../lib/api.ts'
import { SAMPLE } from '../lib/sample.ts'
import { about } from './Week.tsx'

const { from, to, paid } = swapInside(SAMPLE)

/**
 * A pretend exchange and a pretend wallet around the real add-on: the same program, the same message, and the price of this minute.
 * The swap is the one of 24 December. Nobody can sign it, and nothing is sent.
 */
export function Practice() {
  const [isOn, setOn] = useState(false)
  const [isAsking, setAsking] = useState(false)
  const [signs, setSigns] = useState<string | null>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const leaveNext = useRef(false)
  const wallet = useRef<HTMLElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  useEffect(() => hideNotice, [])
  // On a phone the answer is further down: first what Halley says, and then the wallet.
  useEffect(() => {
    if (signs && matchMedia('(max-width: 700px)').matches) (said ? notice : wallet).current?.scrollIntoView()
  }, [signs, said])
  const pick = (on: boolean) => {
    hideNotice()
    setOn(on)
    setSigns(null)
    setSaid(null)
  }
  const swap = (withIt: boolean) => {
    setOn(withIt)
    setAsking(true)
    setSigns(null)
    setSaid(null)
    hideNotice()
    const page = {
      postMessage: (message: { transactionXdr: string }) => {
        setSigns(swapInside(message.transactionXdr).minimum)
        setAsking(false)
      },
    }
    if (withIt)
      watch(page, {
        price: async () => {
          if (!leaveNext.current) return halley.price()
          leaveNext.current = false
          return 'leave it'
        },
        said: now => {
          setSaid(now)
          showNotice(now, () => (leaveNext.current = true), notice.current)
        },
      })
    page.postMessage({ source: 'FREIGHTER_EXTERNAL_MSG_REQUEST', type: 'SUBMIT_TRANSACTION', transactionXdr: SAMPLE } as never)
  }
  const isKept = signs !== null && BigInt(signs) > BigInt(REAL_LOSS.got)
  return (
    <div className="practice">
      <div className="switch" role="group" aria-label="The add-on">
        <button aria-pressed={!isOn} onClick={() => pick(false)}>
          Without Halley
        </button>
        <button aria-pressed={isOn} onClick={() => pick(true)}>
          With Halley
        </button>
      </div>
      <div className="desk">
        <section aria-label="A practice exchange">
          <h2>A practice exchange</h2>
          <dl>
            <dt>You pay</dt>
            <dd>
              {about(paid)} {from}
            </dd>
            <dt>You get</dt>
            <dd>
              {about(REAL_LOSS.got)} {to}
            </dd>
          </dl>
          <button className="b" onClick={() => swap(isOn)} disabled={isAsking}>
            {isAsking ? 'Checking the price' : 'Swap'}
          </button>
        </section>
        <div ref={notice} className="notice" />
        <section ref={wallet} tabIndex={-1} aria-label="A practice wallet" className={signs ? undefined : 'asleep'}>
          <h2>Your wallet</h2>
          <div role="status">
            {signs ? (
              <>
                <p>It asks you to accept at least</p>
                <strong>
                  {about(signs)} {to}
                </strong>
                {isKept ? (
                  <p>The pool pays less, so Stellar would cancel the swap. Your {from} stay.</p>
                ) : (
                  <p>
                    It goes through. But that day your {from} were worth {about(REAL_LOSS.fair)}: <b>${about(REAL_LOSS.lost)} gone.</b>
                  </p>
                )}
                {isOn && said?.answer === 'cannot tell' && <p>There was no fresh price just now, so Halley changed nothing.</p>}
              </>
            ) : (
              <p>Press Swap, and see what it would ask you to sign.</p>
            )}
          </div>
          {signs && !isOn && (
            <button
              className="b"
              onClick={() => {
                // This button goes away, and the keyboard stays where the answer will be.
                wallet.current?.focus({ preventScroll: true })
                swap(true)
              }}
            >
              Again, with Halley
            </button>
          )}
        </section>
      </div>
      <p className="hint">Somebody's real swap of 24 December. Nothing is signed or sent here.</p>
    </div>
  )
}
