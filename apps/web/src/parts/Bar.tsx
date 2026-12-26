import { type Status, whereAndWhy } from '@orbit/sdk'
import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { type Loaded, useNow, useStatus } from '../lib/api.ts'
import { ago } from '../lib/format.ts'
import { useTheme } from '../lib/theme.ts'

const PLACES = [
  ['/fly', 'Follow'],
  ['/size', 'How much'],
  ['/break', 'Break it'],
  ['/incidents', 'Incidents'],
  ['/build', 'Build'],
] as const

const Logo = () => (
  <svg viewBox="0 0 30 30" aria-hidden="true">
    <ellipse cx="15" cy="15" rx="12.5" ry="6.6" transform="rotate(-24 15 15)" fill="none" stroke="currentColor" strokeWidth="2.4" />
    <circle cx="24" cy="7.6" r="4.2" fill="var(--gold)" />
  </svg>
)

/** What the public dollar is doing, in as few words as possible. We never say "home" when we do not know. */
export function words({ data, error }: Loaded<Status>, now: number): { tone: 'gold' | 'red' | 'grey'; text: string } {
  if (error && !data) return { tone: 'grey', text: 'No signal' }
  if (error) return { tone: 'grey', text: 'Signal lost' }
  if (!data) return { tone: 'grey', text: 'Looking' }
  if (data.settingUp) return { tone: 'grey', text: `Setting up, ${data.settingUp.done}/${data.settingUp.of}` }
  if (data.onHold) return { tone: 'grey', text: 'On hold' }
  if (data.dollar === 'stopped') {
    const stop = data.lastLap?.report?.stoppedAt
    const place = stop && whereAndWhy(stop).place
    return { tone: 'red', text: place ? `Stopped at ${place}` : 'Stopped' }
  }
  if (data.dollar === 'travelling') return { tone: 'gold', text: 'Flying now' }
  if (data.dollar === 'home') return { tone: 'gold', text: data.lastHome ? `Home, ${ago(data.lastHome, now)}` : 'Home' }
  return { tone: 'grey', text: data.lastHome ? `Last home ${ago(data.lastHome, now)}` : 'Not flown yet' }
}

export function Bar() {
  const status = useStatus()
  const { tone, text } = words(status, useNow(true, 5_000))
  const { theme, flip } = useTheme()
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    addEventListener('keydown', close)
    return () => removeEventListener('keydown', close)
  }, [])
  const other = theme === 'dark' ? 'Light' : 'Dark'
  return (
    <header className={open ? 'bar open' : 'bar'}>
      <Link className="logo" to="/">
        <Logo />
        Halley
      </Link>
      <nav id="places" aria-label="Main">
        {PLACES.map(([to, name]) => (
          <NavLink key={to} to={to}>
            {name}
          </NavLink>
        ))}
        <button className="flip-inside" onClick={flip}>
          {other} mode
        </button>
      </nav>
      <Link className={`chip ${tone}`} to="/fly" aria-label={`The public dollar: ${text}`}>
        <i />
        {text}
      </Link>
      <button className="pill flip" onClick={flip} aria-label={`Use ${other.toLowerCase()} mode`}>
        {other}
      </button>
      <button className="pill menu" aria-expanded={open} aria-controls="places" onClick={() => setOpen(!open)}>
        {open ? 'Close' : 'Menu'}
      </button>
    </header>
  )
}
