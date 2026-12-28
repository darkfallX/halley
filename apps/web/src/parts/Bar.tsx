import { Link, NavLink } from 'react-router'
import { useTheme } from '../lib/theme.ts'

/** The ring and its dollar. */
const Logo = () => <i className="logo-ring" aria-hidden="true" />

export function Flip() {
  const { theme, flip } = useTheme()
  const other = theme === 'dark' ? 'light' : 'dark'
  return (
    <button className="flip" onClick={e => flip(e.currentTarget)} aria-label={`Use ${other} colours`} title={`Use ${other} colours`}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" />
      </svg>
    </button>
  )
}

export const Bar = () => (
  <header className="bar">
    <Link className="logo" to="/">
      <Logo />
      Halley
    </Link>
    <nav aria-label="Main">
      <NavLink to="/break">Break it</NavLink>
      <NavLink to="/swaps">Swaps</NavLink>
      <NavLink to="/size">Send</NavLink>
      <Link to="/#proof">Proof</Link>
    </nav>
    <Flip />
  </header>
)
