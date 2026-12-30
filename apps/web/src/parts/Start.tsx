import { ApiError, type Rounds } from '@orbit/sdk'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { plainly } from '../lib/api.ts'
import { takeCopy } from '../lib/play.ts'
import { Trouble, Waiting } from './States.tsx'

/** Nobody has to press again while the next copy is being made. After this long, something else is wrong. */
const PATIENCE_MS = 120_000
const isSoon = (error: unknown) => error instanceof ApiError && ['NONE_READY', 'BUSY'].includes(error.code)

type Busy = false | 'taking' | 'waiting'
/** Takes a private copy, and goes to where it can be broken. With a card, that change is made as soon as the copy is open. */
function useTake() {
  const go = useNavigate()
  const [state, setState] = useState<{ busy: Busy; card: string | null; error: string | null }>({ busy: false, card: null, error: null })
  const gone = useRef(false)
  // The next page is small. With it here already, nothing blinks.
  useEffect(() => {
    gone.current = false
    const timer = setTimeout(() => void import('../pages/Round.tsx').catch(() => {}), 1_500)
    return () => {
      gone.current = true
      clearTimeout(timer)
    }
  }, [])
  const take = async (card: string | null = null) => {
    setState({ busy: 'taking', card, error: null })
    for (const until = Date.now() + PATIENCE_MS; !gone.current; ) {
      try {
        const id = await takeCopy(card)
        return gone.current ? undefined : go(`/round/${id}`)
      } catch (error) {
        if (!isSoon(error) || Date.now() > until) {
          const why = error instanceof Error && !('status' in error) ? error.message : plainly(error)
          return setState({ busy: false, card: null, error: why })
        }
        setState({ busy: 'waiting', card, error: null })
        await new Promise(done => setTimeout(done, 4_000))
      }
    }
  }
  return { ...state, take }
}

export function Start({ children }: { children: string }) {
  const { busy, error, take } = useTake()
  return (
    <>
      <button className="b" disabled={!!busy} onClick={() => take()}>
        {!busy ? children : busy === 'taking' ? 'Taking a copy' : 'Making a new copy'}
      </button>
      {error && <Trouble>{error}</Trouble>}
    </>
  )
}

const FAULTS: [card: string, name: string][] = [
  ['pool-a-empty', 'Empty a pool'],
  ['pool-c-frozen', 'Freeze a pool'],
  ['euro-frozen', 'Freeze the euro'],
]
/** Three faults to pick from. One press takes a copy and breaks it, and Halley is not told which. */
export function Faults() {
  const { busy, card, error, take } = useTake()
  return (
    <div className="faults">
      {FAULTS.map(([id, name]) => (
        <button key={id} disabled={!!busy} aria-pressed={card === id} onClick={() => take(id)}>
          {name}
        </button>
      ))}
      {error ? (
        <Trouble>{error}</Trouble>
      ) : busy ? (
        <Waiting>
          {busy === 'taking' ? 'Taking a private copy of the pools for you' : 'Every copy is taken. Making a new one for you'}
        </Waiting>
      ) : (
        <p className="hint">Halley is not told which one you pick.</p>
      )}
    </div>
  )
}

export const Wait = ({ rounds }: { rounds: Rounds | null }) => (
  <p className="hint">
    {rounds?.readyInSeconds
      ? `Every copy is taken. The next one is ready in about ${rounds.readyInSeconds} seconds.`
      : 'Takes about half a minute. Test money only, and nothing to install.'}
  </p>
)
