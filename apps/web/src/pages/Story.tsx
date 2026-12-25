import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useStatus } from '../lib/api.ts'
import { tally } from '../lib/format.ts'
import { useSky } from '../sky/Sky.tsx'
import { clamp, ease, still } from '../sky/controls.ts'
import { STORY, type Scene } from './story.ts'

const BREAK = STORY.findIndex(s => s.id === 'break')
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
  const [broken, setBroken] = useState(false)

  useSky({
    route: 'story',
    aim: () => sceneAt(parts.current),
    names: STORY.map(s => s.ring),
    stopped: broken,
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
      if (Math.abs(sceneAt(parts.current) - BREAK) > 0.7) setBroken(false)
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
            {s.id === 'break' ? (
              <Snap scene={s} broken={broken} setBroken={setBroken} />
            ) : (
              <Words scene={s} first={i === 0}>
                {i === 0 && <Tally />}
              </Words>
            )}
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

function Words({ scene: s, first = false, children }: { scene: Scene; first?: boolean; children?: ReactNode }) {
  const Title = first ? 'h1' : 'h2'
  return (
    <>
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

const NAMED_AFTER = 23
/** Plays back the drill of 24 December, sped up. Real breaking is on its own page. */
function Snap({ scene, broken, setBroken }: { scene: Scene; broken: boolean; setBroken: (to: boolean) => void }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    setSeconds(broken && still() ? NAMED_AFTER : 0)
    if (!broken || still()) return
    const timer = setInterval(() => setSeconds(s => Math.min(NAMED_AFTER, s + 1)), 85)
    return () => clearInterval(timer)
  }, [broken])
  if (!broken)
    return (
      <Words scene={scene}>
        <div className="go">
          <button className="b" onClick={() => setBroken(true)}>
            Break Pool C
          </button>
        </div>
      </Words>
    )
  if (seconds < NAMED_AFTER)
    return (
      <>
        <h2>Looking for it.</h2>
        <div className="big">{seconds} s</div>
        <p>A replay of 24 December, sped up.</p>
      </>
    )
  return (
    <div aria-live="polite">
      <h2 className="alarm">Stopped at Pool C.</h2>
      <p className="fact">It paid 10% less than it promised.</p>
      <p>
        Halley named it 23 seconds after it broke. The stop was written on Stellar, and our treasury refused to trade until it was mended.
      </p>
      <div className="go">
        <Link className="b" to="/break">
          Break one for real
        </Link>
        <button className="b two" onClick={() => setBroken(false)}>
          Mend it
        </button>
      </div>
    </div>
  )
}
