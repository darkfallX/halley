import { useEffect, useState } from 'react'
import { glide } from './motion.ts'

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
  /** The new colours spread over the page from where the visitor pressed. */
  const flip = (from: Element) => {
    const next = theme === 'dark' ? 'light' : 'dark'
    try {
      localStorage.setItem(KEY, next)
    } catch {
      // It still changes for this visit.
    }
    const root = document.documentElement
    root.dataset.flip = 'yes'
    const moving = glide(() => {
      apply(next)
      setTheme(next)
    })
    if (!moving) return void delete root.dataset.flip
    const { left, top, width, height } = from.getBoundingClientRect()
    const [x, y] = [left + width / 2, top + height / 2]
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    void moving.ready.then(
      () =>
        root.animate(
          { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
          { duration: 700, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
        ),
      () => {},
    )
    void moving.finished.finally(() => delete root.dataset.flip).catch(() => {})
  }
  return { theme, flip }
}
