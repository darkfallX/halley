import { type ReactNode, useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { halley, useLoad, useStatus } from '../lib/api.ts'
import { tally } from '../lib/format.ts'
import { GOOD, deed } from '../lib/play.ts'
import { useSky } from '../sky/Sky.tsx'
import { clamp, ease, still } from '../sky/controls.ts'
import { STORY, type Scene } from './story.ts'

const middle = (e: HTMLElement) => e.offsetTop + e.offsetHeight / 2

/** Which scene the middle of the screen is in. In between, it glides from one to the next. */
function sceneAt(parts: HTMLElement[]) {
  const y = scrollY + innerHeight / 2
  for (const [i, part] of parts.entries()) {
    const from = middle(part)
    if (y < from || i === parts.length - 1) return i
    const to = middle(parts[i + 1]!)
    if (y < to) return i + ease(clamp(((y - from) / (to - from) - 0.1) / 0.8))
  }
  return 0
}

export function Story() {
  const main = useRef<HTMLElement>(null)
  const parts = useRef<HTMLElement[]>([])

  useSky({
    route: 'story',
    aim: () => sceneAt(parts.current),
    names: STORY.map(s => s.ring),
    words: i => parts.current[i]?.firstElementChild ?? null,
  })

  useEffect(() => {
    parts.current = [...main.current!.querySelectorAll('section')]
    const calm = still()
    // Words come and go with the camera, and stay put while you read them.
    const follow = () => {
      for (const part of parts.current) {
        const off = middle(part) - scrollY - innerHeight / 2
        const away = off / innerHeight
        const seen = ease(1 - clamp((Math.abs(away) - 0.16) / 0.36))
        const words = part.firstElementChild as HTMLElement
        if (!calm)
          Object.assign(words.style, {
            opacity: String(seen),
            transform: `translateY(${-off * 0.86}px) scale(${1 - Math.abs(clamp(away, -1, 1)) * 0.05})`,
          })
        words.style.pointerEvents = seen < 0.4 ? 'none' : ''
      }
    }
    // The words move while the page does, so the browser misses them when the Tab key goes there. We take it to the right place.
    const meet = ({ target }: FocusEvent) => {
      const part = parts.current.find(p => p.contains(target as Node))
      if (part && (target as Element).matches(':focus-visible'))
        requestAnimationFrame(() => scrollTo({ top: middle(part) - innerHeight / 2 }))
    }
    const page = main.current!
    follow()
    page.addEventListener('focusin', meet)
    addEventListener('scroll', follow, { passive: true })
    addEventListener('resize', follow)
    return () => {
      page.removeEventListener('focusin', meet)
      removeEventListener('scroll', follow)
      removeEventListener('resize', follow)
    }
  }, [])

  return (
    <main ref={main} className="story">
      {STORY.map((s, i) => (
        <section key={s.id} id={s.id}>
          <div>
            <Words scene={s} first={i === 0}>
              {i === 0 && <Tally />}
              {s.id === 'break' && <LastBreak />}
            </Words>
          </div>
        </section>
      ))}
    </main>
  )
}

/** Not part of the story: this is how the public dollar has really been doing, up to a minute ago. */
function Tally() {
  const record = useStatus().data?.record
  if (!record?.due) return null
  return (
    <p className="hint so-far">
      {tally(record).map(sentence => (
        <span key={sentence}>{sentence}</span>
      ))}
    </p>
  )
}

/** The last secret break that anyone made, and whether Halley got it. A miss is told in the same place. */
function LastBreak() {
  const last = useLoad(halley.rounds, 30_000).data?.latest.find(
    r => r.mark && r.played?.card && !r.mark.startsWith('not') && r.mark !== 'set aside',
  )
  if (!last) return null
  const found = GOOD.includes(last.mark!)
  return (
    <p className="hint">
      The last one: somebody {deed(last.played!.card!, last.played!.short)}. Halley{' '}
      {found
        ? `was right${last.seconds === null ? '' : `, ${Math.max(1, Math.round(last.seconds))} seconds later`}`
        : last.mark === 'missed'
          ? 'missed it'
          : 'got it wrong'}
      .
    </p>
  )
}

function Words({ scene: s, first = false, children }: { scene: Scene; first?: boolean; children?: ReactNode }) {
  const Title = first ? 'h1' : 'h2'
  return (
    <>
      {s.note && <p className="hint">{s.note}</p>}
      {s.big && <div className="big">{s.big}</div>}
      <Title>{s.title}</Title>
      {s.text.map(t => (
        <p key={t}>{t}</p>
      ))}
      {s.fact && <p className="fact">{s.fact}</p>}
      {s.code && <code>{s.code}</code>}
      {s.links && (
        <div className="go">
          {s.links.map(l =>
            l.to.startsWith('#') ? (
              <a key={l.to} className={l.quiet ? 'b two' : 'b'} href={l.to}>
                {l.say}
              </a>
            ) : (
              <Link key={l.to} className={l.quiet ? 'b two' : 'b'} to={l.to}>
                {l.say}
              </Link>
            ),
          )}
        </div>
      )}
      {children}
    </>
  )
}
