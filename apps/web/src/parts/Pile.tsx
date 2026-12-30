import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react'
import { SHEETS, type Sheet } from '../lib/sheets.ts'

/** One sheet of the pile. The mark before it is where a link leads, because the sheet itself sticks to the screen. */
export function InPile({ id, children }: { id: Sheet['id']; children: ReactNode }) {
  const nth = SHEETS.findIndex(s => s.id === id)
  const { name, ground } = SHEETS[nth]!
  return (
    <>
      <div className="at" id={id} />
      <section className={`round-sheet half ${ground}`} aria-label={name} style={{ '--nth': nth + 1 } as CSSProperties}>
        {children}
      </section>
    </>
  )
}

/**
 * The front page is a pile of sheets. The browser itself slides them over each other, so scrolling never waits for this program. The
 * program only says how tall each one is, because one that is taller than the screen has to be read to its end before the next covers it.
 */
export function Pile({ children }: { children: ReactNode }) {
  const pile = useRef<HTMLElement>(null)
  useEffect(() => {
    const size = new ResizeObserver(some => {
      for (const { target } of some) (target as HTMLElement).style.setProperty('--tall', `${(target as HTMLElement).offsetHeight}px`)
    })
    for (const e of pile.current!.querySelectorAll('.round-sheet')) size.observe(e)
    return () => size.disconnect()
  }, [])
  /** With the keyboard somebody can go back into a sheet that others cover by now. The pile then goes back too. */
  const uncover = (e: HTMLElement) => {
    const sheet = e.closest<HTMLElement>('.round-sheet')
    if (!sheet || !e.matches(':focus-visible')) return
    const { x, y, width, height } = e.getBoundingClientRect()
    const over = document.elementFromPoint(x + width / 2, y + height / 2)
    if (over && (e.contains(over) || over.contains(e))) return
    const mark = sheet.previousElementSibling
    const start = mark ? scrollY + mark.getBoundingClientRect().top : 0
    const down = y - sheet.getBoundingClientRect().top - innerHeight / 2
    scrollTo({ top: start + Math.max(0, Math.min(down, sheet.offsetHeight - innerHeight)), behavior: 'instant' })
  }
  return (
    <main className="pile" ref={pile} onFocus={e => uncover(e.target)}>
      {children}
    </main>
  )
}
