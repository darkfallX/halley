import { ApiError, type Rounds } from '@orbit/sdk'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { plainly } from '../lib/api.ts'
import { takeCopy } from '../lib/play.ts'
import { Trouble } from './States.tsx'

/** Nobody has to press again while the next copy is being made. After this long, something else is wrong. */
const PATIENCE_MS = 120_000
const isSoon = (error: unknown) => error instanceof ApiError && ['NONE_READY', 'BUSY'].includes(error.code)

/** Somebody pressed the button before the program was here (see main.ts). The build writes this page where there is no document. */
const tapped = () => typeof document !== 'undefined' && document.documentElement.dataset.tapped === 'yes'

/** Takes a private copy, and goes to where it can be broken. */
export function Start({ children }: { children: string }) {
  const go = useNavigate()
  const [state, setState] = useState<{ busy: false | 'taking' | 'waiting'; error: string | null }>(() => ({
    busy: tapped() ? 'taking' : false,
    error: null,
  }))
  const gone = useRef(false)
  // The next page is small. With it here already, the ring does not blink.
  useEffect(() => {
    gone.current = false
    const timer = setTimeout(() => void import('../pages/Round.tsx').catch(() => {}), 1_500)
    return () => {
      gone.current = true
      clearTimeout(timer)
    }
  }, [])
  const start = async () => {
    setState({ busy: 'taking', error: null })
    for (const until = Date.now() + PATIENCE_MS; !gone.current; ) {
      try {
        const id = await takeCopy()
        return gone.current ? undefined : go(`/round/${id}`)
      } catch (error) {
        if (!isSoon(error) || Date.now() > until)
          return setState({ busy: false, error: error instanceof Error && !('status' in error) ? error.message : plainly(error) })
        setState({ busy: 'waiting', error: null })
        await new Promise(done => setTimeout(done, 4_000))
      }
    }
  }
  // They tapped while the page was still coming.
  useEffect(() => {
    if (!tapped()) return
    delete document.documentElement.dataset.tapped
    void start()
  }, [])
  return (
    <>
      <button className="b" disabled={!!state.busy} onClick={start}>
        {!state.busy ? children : state.busy === 'taking' ? 'Taking a copy' : 'Making a new copy'}
      </button>
      {state.error && <Trouble>{state.error}</Trouble>}
    </>
  )
}

export const Wait = ({ rounds }: { rounds: Rounds | null }) => (
  <p className="hint">
    {rounds?.readyInSeconds
      ? `Every copy is taken. The next one is ready in about ${rounds.readyInSeconds} seconds.`
      : 'Takes about half a minute. Test money only, and nothing to install.'}
  </p>
)
