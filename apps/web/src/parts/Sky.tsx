import { useEffect, useRef } from 'react'
import { isCalm } from '../lib/motion.ts'

type View = {
  w: number
  h: number
  /** The ring: its middle and half its width */
  x: number
  y: number
  r: number
  /** The top and half the width of the words below the ring */
  words: { top: number; half: number }
  mouse: { x: number; y: number } | null
  dark: boolean
}
type Painter = (view: View, time: number, passed: number) => void

const chance = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** How many sizes the pieces come in */
const LEVELS = 10
type Piece = { x: number; y: number; a: number; b: number; clear: number }
/** Every place where a piece can hang. There is none behind words, inside the ring or behind the bar. */
function places({ w, h, x, y, r, words }: View): Piece[] {
  const step = w < 700 ? 19 : 25
  const all: Piece[] = []
  for (let row = 2; row * step < h; row++)
    for (let col = 0; col * step < w; col++) {
      const [a, b] = [chance(row * 211 + col), chance(row * 211 + col + 7_919)]
      const [px, py] = [(col + 0.12 + a * 0.76) * step, (row + 0.12 + b * 0.76) * step]
      const clear =
        smooth((Math.hypot(px - x, py - y) - r * 1.06) / 34) *
        Math.max(smooth((Math.abs(px - x) - words.half) / 40), smooth((words.top - 8 - py) / 24)) *
        smooth((h - py) / 90) *
        smooth((py - 64) / 60)
      if (clear > 0.04) all.push({ x: px, y: py, a, b, clear })
    }
  return all
}

/** Small pieces without weight, around the mouse. They all lean away from it, and swell as slow waves go through them. */
function float(c: CanvasRenderingContext2D): Painter {
  const at = { x: 0, y: 0, here: false }
  let of = ''
  let pieces: Piece[] = []
  return (view, time, passed) => {
    const { w, h, x, y, r, words, mouse, dark } = view
    const size = [w, h, x, y, r, words.top, words.half].join()
    if (size !== of) [of, pieces] = [size, places(view)]
    // Without a mouse the middle of it all wanders by itself: from side to side on a wide screen, and above the ring on a phone.
    const small = w < 700
    const free = small
      ? { x: x + Math.sin(time * 0.21) * w * 0.34, y: y - r * (1.12 + 0.2 * Math.cos(time * 0.17)) }
      : { x: x + Math.cos(time * 0.13 - 0.5) * Math.min(w * 0.33, r * 1.9), y: y + Math.sin(time * 0.19) * r * 0.5 }
    const to = mouse ?? free
    if (!at.here) Object.assign(at, free, { here: true })
    const follow = 1 - Math.exp(-passed * (mouse ? 3.4 : 1.1))
    at.x += (to.x - at.x) * follow
    at.y += (to.y - at.y) * follow
    const reach = small ? r * 2.7 : Math.min(760, w * 0.47)
    const [room, wide, start] = small ? [26, 70, 24] : [46, 120, 50]
    const paths = Array.from({ length: LEVELS * 2 }, () => new Path2D())
    for (const { x: x0, y: y0, a, b, clear } of pieces) {
      const px = x0 + Math.sin(time * 0.6 + a * 6.3) * 3.5
      const py = y0 + Math.cos(time * 0.5 + b * 6.3) * 3.5
      const [dx, dy] = [px - at.x, py - at.y]
      const far = Math.sqrt(dx * dx + dy * dy) || 1
      if (far > reach) continue
      // Room around the mouse, then most of them, then fewer and fewer.
      const push = far < wide * 3 ? room * Math.exp(-((far / wide) ** 2)) : 0
      const around = smooth((far + push - start) / (wide - 10)) * (1 - smooth((far - reach * 0.3) / (reach * 0.7))) * clear
      if (around < 0.04) continue
      const wave = 0.5 + 0.5 * Math.sin(far * 0.021 - time * 1.25 + Math.sin(Math.atan2(dy, dx) * 3 + time * 0.3) * 1.1)
      const size = around * (0.25 + 0.75 * wave)
      if (size < 0.04) continue
      const [ux, uy] = [dx / far, dy / far]
      const [mx, my] = [px + ux * push, py + uy * push]
      const long = size * (1.2 + a * 3.4)
      const path = paths[(b < 0.62 ? 0 : LEVELS) + Math.min(LEVELS - 1, Math.floor(size * LEVELS))]!
      path.moveTo(mx - ux * long, my - uy * long)
      path.lineTo(mx + ux * long, my + uy * long)
    }
    // A few strokes with many pieces in each cost far less than one stroke for every piece.
    c.lineCap = 'round'
    paths.forEach((path, n) => {
      const golden = n < LEVELS
      const size = ((n % LEVELS) + 0.5) / LEVELS
      c.globalAlpha = Math.min(1, size * 1.5) * (golden ? 1 : dark ? 0.55 : 0.42)
      c.strokeStyle = golden ? '#ffb800' : dark ? '#f6f7f9' : '#0a0d14'
      c.lineWidth = 1 + size * 2.1
      c.stroke(path)
    })
    c.globalAlpha = 1
  }
}

/** What lies behind the first screen. Only a decoration: it says nothing that is not also said in words. */
export function Sky() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const e = canvas.current!
    const box = e.closest('section')!
    const c = e.getContext('2d')
    if (!c) return
    const draw = float(c)
    const view: View = { w: 0, h: 0, x: 0, y: 0, r: 0, words: { top: 0, half: 0 }, mouse: null, dark: false }
    let calm = isCalm()
    let time = 4
    const paint = (passed: number) => {
      c.clearRect(0, 0, view.w, view.h)
      draw(view, time, passed)
    }
    const measure = () => {
      const [o, ring, below] = [e, box.querySelector('.ring')!, box.querySelector('.below')!].map(b => b.getBoundingClientRect())
      const r = ring!.width / 2
      const words = { top: below!.top - o!.top, half: Math.min(below!.width / 2, 190) }
      Object.assign(view, { w: o!.width, h: o!.height, r, x: ring!.left - o!.left + r, y: ring!.top - o!.top + r, words })
      view.dark = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim().startsWith('#f')
      const sharp = Math.min(devicePixelRatio || 1, 2)
      e.width = Math.round(o!.width * sharp)
      e.height = Math.round(o!.height * sharp)
      c.setTransform(sharp, 0, 0, sharp, 0, 0)
      paint(0)
    }
    let frame = 0
    let last = 0
    let slow = 0
    let work = 0
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop)
      const took = last ? now - last : 0
      // They move slowly. A weak computer draws half as many of these pictures, and has the rest of its time for the page.
      if (last && work > 6 && took < 30) return
      last = now
      time += Math.min(took, 60) / 1_000
      const began = performance.now()
      paint(Math.min(took, 60) / 1_000)
      work += (performance.now() - began - work) * 0.1
      slow = took > 80 && took < 1_000 ? slow + 1 : Math.max(0, slow - 0.2)
      if (slow < 15) return
      calm = true
      cancelAnimationFrame(frame)
    }
    const go = (on: boolean) => {
      cancelAnimationFrame(frame)
      last = 0
      if (on && !calm) frame = requestAnimationFrame(loop)
    }
    const size = new ResizeObserver(measure)
    size.observe(box)
    const theme = new MutationObserver(measure)
    theme.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    // It rests as soon as nobody can see it.
    const seen = new IntersectionObserver(([s]) => go(!!s?.isIntersecting))
    seen.observe(e)
    const move = (p: PointerEvent) => {
      if (p.pointerType !== 'mouse') return
      const o = e.getBoundingClientRect()
      view.mouse = { x: p.clientX - o.left, y: p.clientY - o.top }
    }
    const leave = () => (view.mouse = null)
    box.addEventListener('pointermove', move)
    box.addEventListener('pointerleave', leave)
    return () => {
      go(false)
      size.disconnect()
      theme.disconnect()
      seen.disconnect()
      box.removeEventListener('pointermove', move)
      box.removeEventListener('pointerleave', leave)
    }
  }, [])
  return (
    <div className="sky" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  )
}
