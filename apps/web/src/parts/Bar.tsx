import { Link } from 'react-router'
import { IN_BAR, SHEETS, type Sheet } from '../lib/sheets.ts'
import { useTheme } from '../lib/theme.ts'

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

/** It floats over the page: along the top on a computer, and at the thumb on a phone. */
export const Bar = ({ here }: { here: Sheet['id'] | undefined }) => (
  <header className="bar">
    <Link className="logo" to="/">
      <i className="logo-ring" aria-hidden="true" />
      <span>Halley</span>
    </Link>
    <nav aria-label="Main">
      {SHEETS.filter(s => IN_BAR.includes(s.id)).map(({ id, name }) => (
        <Link key={id} to={`/#${id}`} aria-current={id === here ? 'true' : undefined}>
          {name}
        </Link>
      ))}
    </nav>
    <Flip />
  </header>
)
