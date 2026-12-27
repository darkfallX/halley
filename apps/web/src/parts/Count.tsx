import { useEffect, useRef } from 'react'
import { countedTo, isCalm } from '../lib/motion.ts'

const COUNT_MS = 1_100
/** A number that counts up once, when somebody gets to it. The page itself always holds the whole number. */
export function Count({ children }: { children: string }) {
  const here = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const e = here.current!
    if (isCalm()) return
    let frame = 0
    const watch = new IntersectionObserver(([seen]) => {
      if (!seen?.isIntersecting) return
      watch.disconnect()
      const began = performance.now()
      const next = () => {
        const done = Math.min(1, (performance.now() - began) / COUNT_MS)
        e.textContent = countedTo(children, 1 - (1 - done) ** 4)
        if (done < 1) frame = requestAnimationFrame(next)
      }
      next()
    })
    watch.observe(e)
    return () => {
      watch.disconnect()
      cancelAnimationFrame(frame)
      e.textContent = children
    }
  }, [children])
  return <span ref={here}>{children}</span>
}
