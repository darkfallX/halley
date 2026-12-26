import { useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'
const KEY = 'halley-theme'
const saved = (): Theme => {
  try {
    return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light' // private windows may not let us remember
  }
}
const apply = (theme: Theme) => {
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'dark' ? '#08090c' : '#ffffff')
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
