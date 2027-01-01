import { askNotice, hideNotice, showNotice } from '@orbit/addon/notice'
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
  const [isCancelled, setCancelled] = useState(false)
  const leaveNext = useRef(false)
  /** An answer to an earlier press must not show up in this one. */
  const press = useRef(0)
  const wallet = useRef<HTMLElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  useEffect(() => hideNotice, [])
  // On a phone the answer is further down: first what Halley says, and then the wallet.
  useEffect(() => {
    if ((signs || said) && matchMedia('(max-width: 700px)').matches) (said ? notice : wallet).current?.scrollIntoView()
  }, [signs, said])
  const pick = (on: boolean) => {
    press.current++
    hideNotice()
    setAsking(false)
    setOn(on)
    setSigns(null)
    setSaid(null)
    setCancelled(false)
  }
  const swap = (withIt: boolean) => {
    setOn(withIt)
    setAsking(true)
    setSigns(null)
    setSaid(null)
    setCancelled(false)
    const mine = ++press.current
    hideNotice()
    const page = {
      postMessage: (message: { transactionXdr?: string }) => {
        if (mine !== press.current) return
        if (message.transactionXdr) setSigns(swapInside(message.transactionXdr).minimum)
        else setCancelled(true)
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
          if (mine !== press.current) return
          setSaid(now)
          showNotice(now, () => (leaveNext.current = true), notice.current)
        },
        ask: async now => {
          if (mine !== press.current) return false
          setSaid(now)
          const goesOn = await askNotice(now, notice.current)
          // The question goes away, and the keyboard moves on to the answer.
          if (mine === press.current) wallet.current?.focus({ preventScroll: true })
          return goesOn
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
            {!isAsking ? 'Swap' : said ? 'Waiting for you' : 'Checking'}
          </button>
        </section>
        <div ref={notice} className="notice" />
        <section ref={wallet} tabIndex={-1} aria-label="A practice wallet" className={signs || isCancelled ? undefined : 'asleep'}>
          <h2>Your wallet</h2>
          <div role="status">
            {signs ? (
              <>
                <p>You accept at least</p>
                <strong>
                  {about(signs)} {to}
                </strong>
                {isKept ? (
                  <p>Stellar would cancel it. Your money stays.</p>
                ) : (
                  <p>
                    It goes through. <b>${about(REAL_LOSS.lost)} gone.</b>
                    <small>
                      Worth {about(REAL_LOSS.fair)} {to} that day
                    </small>
                  </p>
                )}
                {isOn && said?.answer === 'cannot tell' && <p>You went on without Halley.</p>}
              </>
            ) : isCancelled ? (
              <p>You cancelled it. Your money stays.</p>
            ) : (
              <p>{isAsking && said ? 'It has heard nothing yet.' : 'Press Swap.'}</p>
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
      <p className="hint">Somebody's real swap of 24 December, at today's price. Nothing is signed or sent.</p>
    </div>
  )
}
