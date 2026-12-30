import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from 'react'
import { isCalm } from '../lib/motion.ts'
import { CARDS } from '../words.ts'
import { Became } from './States.tsx'

const ALL = CARDS.length
const SIDE = (ALL - 1) / 2
/** The visitor first sees what was lost, and then what Halley does about it. */
const TURN_AFTER_MS = 2_600
/** So many pixels under a finger are one card. */
const ONE_CARD = 110

const Arrow = ({ back }: { back?: boolean }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={back ? 'M20 12H5M11 5.5 4.5 12l6.5 6.5' : 'M4 12h15M13 5.5 19.5 12 13 18.5'} />
  </svg>
)

type Card = (typeof CARDS)[number]
/** `now` is what happened when we ran it again with Halley: the money stayed, or Halley missed it. */
const Face = ({ card, now, hidden }: { card: Card; now?: 'kept' | 'missed' | false; hidden: boolean }) => (
  <span className={now === 'kept' ? 'face kept' : 'face'} aria-hidden={hidden}>
    <span className="when">
      <span>{card.day}</span>
      <span>Soroswap</span>
    </span>
    <span className="what">
      {now === 'kept' ? 'Halley said no' : now ? 'Halley missed it' : 'Lost'}
      <b>{now === 'kept' ? 'Nothing lost' : `$${card.lost}`}</b>
    </span>
    <span className="swap">
      <b>{card.paid}</b>{' '}
      {now === 'kept' ? (
        'stayed'
      ) : (
        <>
          <b>
            <Became /> {card.got}
          </b>
        </>
      )}
      <small>{now ? 'Run again with test money' : 'Somebody\u2019s real swap'}</small>
    </span>
  </span>
)

/** Real losses, held like a hand of cards. With Halley, each one turns black, but for those that it missed. */
export function Hand() {
  const [front, setFront] = useState(0)
  const [isOn, setOn] = useState(false)
  const touched = useRef(false)
  const hand = useRef<HTMLDivElement>(null)
  const from = useRef<number | null>(null)
  const dragged = useRef(false)
  const next = useRef(0)
  useEffect(() => {
    if (isCalm()) return setOn(true)
    const timer = setTimeout(() => touched.current || setOn(true), TURN_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  const show = (nth: number) => {
    touched.current = true
    setFront((nth + ALL) % ALL)
  }
  const pick = (on: boolean) => {
    touched.current = true
    setOn(on)
  }
  /** The whole hand follows the finger, and then the nearest card comes to the front. */
  const pull = (by: number | null) => {
    cancelAnimationFrame(next.current)
    // A finger reports more often than the screen draws, and only the last word counts.
    next.current = requestAnimationFrame(() => {
      hand.current?.classList.toggle('held', by !== null)
      const far = String(by === null ? 0 : Math.max(-1.4, Math.min(1.4, by / ONE_CARD)))
      for (const card of hand.current?.children ?? []) (card as HTMLElement).style.setProperty('--pull', far)
    })
  }
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return
    from.current = e.clientX
    dragged.current = false
  }
  const move = (e: PointerEvent) => {
    if (from.current === null) return
    const by = e.clientX - from.current
    if (!dragged.current && Math.abs(by) < 8) return
    if (!dragged.current) hand.current!.setPointerCapture(e.pointerId)
    dragged.current = true
    pull(by)
  }
  const up = (e: PointerEvent) => {
    if (from.current === null) return
    const by = e.clientX - from.current
    from.current = null
    if (!dragged.current) return
    pull(null)
    if (Math.abs(by) > 36) show(front - Math.sign(by) * Math.max(1, Math.round(Math.abs(by) / ONE_CARD / 1.2)))
  }
  return (
    <>
      <div
        className={isOn ? 'hand on' : 'hand'}
        ref={hand}
        role="group"
        aria-label="Real swaps that lost money in one week"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {CARDS.map((card, nth) => {
          const at = ((nth - front + SIDE + ALL) % ALL) - SIDE
          const far = Math.abs(at)
          return (
            <button
              key={card.tx}
              className={`swap-card ${far ? `back-${far}` : 'front'}`}
              style={{ '--at': at } as CSSProperties}
              tabIndex={far ? -1 : 0}
              aria-hidden={far > 0}
              onClick={() => dragged.current || show(nth)}
            >
              <Face card={card} now={isOn && !card.stopped && 'missed'} hidden={isOn && card.stopped} />
              {card.stopped && <Face card={card} now="kept" hidden={!isOn} />}
            </button>
          )
        })}
      </div>
      <div className="hands">
        <button className="step" aria-label="The swap before" onClick={() => show(front - 1)}>
          <Arrow back />
        </button>
        <div className={isOn ? 'ways-two on' : 'ways-two'} role="group" aria-label="The same swaps">
          <button aria-pressed={!isOn} onClick={() => pick(false)}>
            Without
          </button>
          <button aria-pressed={isOn} onClick={() => pick(true)}>
            With Halley
          </button>
        </div>
        <button className="step" aria-label="The next swap" onClick={() => show(front + 1)}>
          <Arrow />
        </button>
      </div>
    </>
  )
}
