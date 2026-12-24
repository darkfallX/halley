import { ApiError, Halley, type Status } from '@orbit/sdk'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

/** One client for the whole site, so that one session covers everything a visitor starts. */
export const halley = new Halley()

export type Loaded<T> = { data: T | null; /** Why the newest try failed. `data` is then the last good answer. */ error: string | null; again: () => void }

/** Loads something, and keeps it fresh if `every` is given. Hidden tabs do not ask. */
export function useLoad<T>(load: () => Promise<T>, every: number | null = null, key = ''): Loaded<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key, data: null, error: null })
  const latest = useRef(load)
  latest.current = load
  const [round, setRound] = useState(0)
  useEffect(() => {
    let [gone, timer] = [false, 0]
    const ask = async () => {
      if (!document.hidden) {
        try {
          const data = await latest.current()
          if (!gone) setState({ key, data, error: null })
        } catch (error) {
          if (!gone) setState(old => ({ key, data: old.key === key ? old.data : null, error: plainly(error) }))
        }
      }
      if (every && !gone) timer = window.setTimeout(ask, every)
    }
    void ask()
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [every, key, round])
  const again = useCallback(() => setRound(n => n + 1), [])
  return { data: state.key === key ? state.data : null, error: state.key === key ? state.error : null, again }
}

export function plainly(error: unknown): string {
  if (error instanceof ApiError) return sentence(error.message)
  return 'We could not reach Halley. Check your connection and try again.'
}
export const sentence = (text: string) => (text ? `${text[0]!.toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}` : '')

export const StatusContext = createContext<Loaded<Status>>({ data: null, error: null, again: () => {} })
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
