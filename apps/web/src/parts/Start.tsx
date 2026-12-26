import type { Rounds } from '@orbit/sdk'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { plainly } from '../lib/api.ts'
import { takeCopy } from '../lib/play.ts'
import { Trouble } from './States.tsx'

/** Takes a private copy, and goes to where it can be broken. */
export function Start({ children }: { children: string }) {
  const go = useNavigate()
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  // The next page is small. With it here already, the ring does not blink.
  useEffect(() => {
    const timer = setTimeout(() => void import('../pages/Round.tsx').catch(() => {}), 1_500)
    return () => clearTimeout(timer)
  }, [])
  const start = async () => {
    setState({ busy: true, error: null })
    try {
      const id = await takeCopy()
      go(`/round/${id}`)
    } catch (error) {
      setState({ busy: false, error: error instanceof Error && !('status' in error) ? error.message : plainly(error) })
    }
  }
  return (
    <>
      <button className="b" disabled={state.busy} onClick={start}>
        {state.busy ? 'Taking a copy' : children}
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
