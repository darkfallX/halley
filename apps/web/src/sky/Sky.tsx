import { useEffect, useRef, useState } from 'react'
import { useStatus } from '../lib/api.ts'
import { type Controls, calm, controls } from './controls.ts'
import { type Pictures, fetchFirst } from './pictures.ts'

const fly = () => import('./flight.ts')

/** The sky behind every page. Until it is ready, and wherever it cannot run, there is a still picture of the same view. */
export function Sky() {
  const [canvas, labels] = [useRef<HTMLCanvasElement>(null), useRef<HTMLDivElement>(null)]
  const [state, setState] = useState<'loading' | 'flying' | 'still'>('loading')
  // Building the sky keeps the page busy for a moment. Where the dollar is comes first.
  const { data, error } = useStatus()
  const [late, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 4_000)
    return () => clearTimeout(timer)
  }, [])
  const go = late || !!data || !!error
  // What the sky needs sets off at once, though, and arrives meanwhile.
  const pictures = useRef<Pictures>(null)
  useEffect(() => {
    pictures.current ??= fetchFirst(controls.theme)
    fly().catch(() => {})
  }, [])
  useEffect(() => {
    if (!go) return
    let [gone, land] = [false, () => {}]
    // Two frames, so that the news is really on the screen.
    new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      .then(fly)
      .then(({ takeOff }) =>
        gone ? undefined : takeOff(canvas.current!, labels.current!, controls, pictures.current!, () => setState('still')),
      )
      .then(stop => {
        if (!stop) return
        if (gone) return stop()
        land = stop
        setState('flying')
      })
      .catch((error: unknown) => {
        console.warn('No moving sky here, so there is a still one:', error)
        if (!gone) setState('still')
      })
    return () => {
      gone = true
      land()
    }
  }, [go])
  return (
    <div className={`sky ${state}`} aria-hidden="true">
      <div className="sky-still" />
      <canvas ref={canvas} />
      <div className="sky-shade" />
      <div ref={labels} />
    </div>
  )
}

/** Tells the sky what this page wants. Whatever a page leaves out goes back to normal. */
export function useSky(want: Partial<Omit<Controls, 'theme'>>) {
  useEffect(() => void Object.assign(controls, calm(), want))
}
