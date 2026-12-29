import { ApiError, Halley, type Status } from '@orbit/sdk'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

/** One client for the whole site, so that one session covers everything a visitor starts. */
export const halley = new Halley()

export type Loaded<T> = {
  data: T | null /** Why the newest try failed. `data` is then the last good answer. */
  error: string | null /** The server answered: there is no such thing. Asking again would not help. */
  lost: boolean
  again: () => void
}

/** Does it now, or as soon as somebody looks at this tab. Gives back a way to call it off. */
export function whenSeen(act: () => void): () => void {
  if (!document.hidden) {
    act()
    return () => {}
  }
  document.addEventListener('visibilitychange', act, { once: true })
  return () => document.removeEventListener('visibilitychange', act)
}

/** Loads something, and keeps it fresh if `every` is given. A hidden tab does not ask. It does so as soon as somebody looks at it. */
export function useLoad<T>(load: () => Promise<T>, every: number | null = null, key = ''): Loaded<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null; lost: boolean }>({
    key,
    data: null,
    error: null,
    lost: false,
  })
  const latest = useRef(load)
  latest.current = load
  const [round, setRound] = useState(0)
  useEffect(() => {
    let [gone, timer, lost, callOff] = [false, 0, false, () => {}]
    const ask = async () => {
      try {
        const data = await latest.current()
        if (!gone) setState({ key, data, error: null, lost: false })
      } catch (error) {
        lost = isLost(error)
        if (!gone) setState(old => ({ key, data: old.key === key ? old.data : null, error: plainly(error), lost }))
      }
      if (every && !gone && !lost) timer = window.setTimeout(next, every)
    }
    const next = () => void (callOff = whenSeen(ask))
    next()
    return () => {
      gone = true
      clearTimeout(timer)
      callOff()
    }
  }, [every, key, round])
  const again = useCallback(() => setRound(n => n + 1), [])
  return state.key === key ? { ...state, again } : { data: null, error: null, lost: false, again }
}

export const isLost = (error: unknown) => error instanceof ApiError && [400, 404].includes(error.status)
export function plainly(error: unknown): string {
  if (error instanceof ApiError) return sentence(error.message)
  if (error instanceof Error && error.name === 'TimeoutError') return 'The quote took too long. Ask again before sending.'
  return 'We could not reach Halley. Check your connection and try again.'
}
export const sentence = (text: string) => (text ? `${text[0]!.toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}` : '')

export const StatusContext = createContext<Loaded<Status>>({ data: null, error: null, lost: false, again: () => {} })
export const useStatus = () => useContext(StatusContext)

/** Counts up once a second while `on`, for clocks on the page. */
export function useNow(on = true, every = 1_000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [on, every])
  return now
}
