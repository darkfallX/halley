import { useEffect, useState } from 'react'
import { type Theme, controls } from '../sky/controls.ts'

const KEY = 'halley-theme'
const saved = (): Theme => {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark' // private windows may not let us remember
  }
}
const apply = (theme: Theme) => {
  controls.theme = document.documentElement.dataset.theme = theme as Theme
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'dark' ? '#04050a' : '#ffffff')
}
apply(saved())

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(saved)
  useEffect(() => apply(theme), [theme])
  const flip = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    try {
      localStorage.setItem(KEY, next)
    } catch {
      // It still changes for this visit.
    }
    setTheme(next)
  }
  return { theme, flip }
}
