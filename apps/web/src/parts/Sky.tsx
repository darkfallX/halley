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

const chance = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}
const isSmall = (view: View) => view.w < 700

/** Every place where a piece can hang, as x, y, two chances and how clear it is there. None is behind words, the ring or the bar. */
function places(view: View) {
  const { w, h, x, y, r, words } = view
  const step = isSmall(view) ? 19 : 25
  const all: number[] = []
  for (let row = 2; row * step < h; row++)
    for (let col = 0; col * step < w; col++) {
      const [a, b] = [chance(row * 211 + col), chance(row * 211 + col + 7_919)]
      const [px, py] = [(col + 0.12 + a * 0.76) * step, (row + 0.12 + b * 0.76) * step]
      const clear =
        smooth((Math.hypot(px - x, py - y) - r * 1.06) / 34) *
        Math.max(smooth((Math.abs(px - x) - words.half) / 40), smooth((words.top - 8 - py) / 24)) *
        smooth((h - py) / 90) *
        smooth((py - 64) / 60)
      if (clear > 0.04) all.push(px, py, a, b, clear)
    }
  return new Float32Array(all)
}

/** The graphics chip moves the pieces. They all lean away from `at`, make room for it, and swell as slow waves go through them. */
const MOVE = `#version 300 es
in vec2 corner,place;in vec3 kind;
uniform vec2 size,at;uniform float time,reach,room,wide,start,dark;
out vec2 spot;out vec4 paint;flat out vec2 shape;
void main(){
float a=kind.x,b=kind.y;
vec2 p=place+vec2(sin(time*.6+a*6.3),cos(time*.5+b*6.3))*3.5,d=p-at;
float far=max(length(d),1.);vec2 u=d/far;
float push=room*exp(-far*far/(wide*wide));
float around=smoothstep(0.,1.,(far+push-start)/(wide-10.))*(1.-smoothstep(reach*.3,reach,far))*kind.z;
float wave=.5+.5*sin(far*.021-time*1.25+sin(atan(d.y,d.x)*3.+time*.3)*1.1);
float s=around*(.25+.75*wave);
bool gold=b<.62;
shape=vec2(s*(1.2+a*3.4),.5+s*1.05);
spot=corner*(shape.yy+vec2(shape.x,0.)+1.);
p+=u*push+u*spot.x+vec2(-u.y,u.x)*spot.y;
float strong=s<.04?0.:min(1.,s*1.5)*(gold?1.:mix(.42,.55,dark));
paint=vec4(gold?vec3(1.,.7216,0.):mix(vec3(.039,.051,.078),vec3(.965,.969,.976),dark),1.)*strong;
gl_Position=s<.04?vec4(2.,2.,0.,1.):vec4(p.x/size.x*2.-1.,1.-p.y/size.y*2.,0.,1.);}`
/** Each piece is a short stroke with round ends. */
const FILL = `#version 300 es
precision mediump float;
in vec2 spot;in vec4 paint;flat in vec2 shape;uniform float sharp;out vec4 colour;
void main(){
float away=length(vec2(max(abs(spot.x)-shape.x,0.),spot.y))-shape.y;
colour=paint*clamp(.5-away*sharp,0.,1.);}`

/** Null where the browser cannot draw it. The page is whole without it. */
function float(canvas: HTMLCanvasElement) {
  const quick = canvas.getContext('webgl2', { antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true })
  const g = quick ?? canvas.getContext('webgl2', { antialias: false })
  const program = g?.createProgram()
  if (!g || !program) return null
  for (const [kind, text] of [
    [g.VERTEX_SHADER, MOVE],
    [g.FRAGMENT_SHADER, FILL],
  ] as const) {
    const part = g.createShader(kind)
    if (!part) return null
    g.shaderSource(part, text)
    g.compileShader(part)
    g.attachShader(program, part)
  }
  g.linkProgram(program)
  if (!g.getProgramParameter(program, g.LINK_STATUS)) return null
  g.useProgram(program)
  g.enable(g.BLEND)
  g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA)
  const names = ['size', 'at', 'time', 'reach', 'room', 'wide', 'start', 'dark', 'sharp'] as const
  const to = Object.fromEntries(names.map(n => [n, g.getUniformLocation(program, n)])) as Record<
    (typeof names)[number],
    WebGLUniformLocation
  >
  const feed = (name: string, count: number, stride: number, offset: number, each: number) => {
    const where = g.getAttribLocation(program, name)
    g.enableVertexAttribArray(where)
    g.vertexAttribPointer(where, count, g.FLOAT, false, stride, offset)
    g.vertexAttribDivisor(where, each)
  }
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer())
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW)
  feed('corner', 2, 0, 0, 0)
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer())
  feed('place', 2, 20, 0, 1)
  feed('kind', 3, 20, 8, 1)
  let many = 0
  const at = { x: 0, y: 0, here: false }
  return {
    /** Without a graphics chip there is one still picture. */
    quick: !!quick,
    fit(view: View) {
      const all = places(view)
      many = all.length / 5
      g.bufferData(g.ARRAY_BUFFER, all, g.STATIC_DRAW)
      const small = isSmall(view)
      g.viewport(0, 0, canvas.width, canvas.height)
      g.uniform2f(to.size, view.w, view.h)
      g.uniform1f(to.reach, small ? view.r * 2.7 : Math.min(760, view.w * 0.47))
      g.uniform1f(to.room, small ? 26 : 46)
      g.uniform1f(to.wide, small ? 70 : 120)
      g.uniform1f(to.start, small ? 24 : 50)
      g.uniform1f(to.dark, view.dark ? 1 : 0)
      g.uniform1f(to.sharp, canvas.width / view.w)
    },
    draw(view: View, time: number, passed: number) {
      const { w, x, y, r, mouse } = view
      // Without a mouse the middle of it all wanders by itself: from side to side on a wide screen, and above the ring on a phone.
      const free = isSmall(view)
        ? { x: x + Math.sin(time * 0.21) * w * 0.34, y: y - r * (1.12 + 0.2 * Math.cos(time * 0.17)) }
        : { x: x + Math.cos(time * 0.13 - 0.5) * Math.min(w * 0.33, r * 1.9), y: y + Math.sin(time * 0.19) * r * 0.5 }
      const next = mouse ?? free
      if (!at.here) Object.assign(at, free, { here: true })
      const follow = 1 - Math.exp(-passed * (mouse ? 3.4 : 1.1))
      at.x += (next.x - at.x) * follow
      at.y += (next.y - at.y) * follow
      g.uniform2f(to.at, at.x, at.y)
      g.uniform1f(to.time, time)
      g.clear(g.COLOR_BUFFER_BIT)
      g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, many)
    },
  }
}

/** What lies behind the first screen. Only a decoration: it says nothing that is not also said in words. */
export function Sky() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const e = canvas.current!
    const box = e.closest('section')!
    const sky = float(e)
    if (!sky) return
    const view: View = { w: 0, h: 0, x: 0, y: 0, r: 0, words: { top: 0, half: 0 }, mouse: null, dark: false }
    let calm = isCalm() || !sky.quick
    let time = 4
    const measure = () => {
      const [o, ring, below] = [e, box.querySelector('.ring')!, box.querySelector('.below')!].map(b => b.getBoundingClientRect())
      const r = ring!.width / 2
      const words = { top: below!.top - o!.top, half: Math.min(below!.width / 2, 190) }
      Object.assign(view, { w: o!.width, h: o!.height, r, x: ring!.left - o!.left + r, y: ring!.top - o!.top + r, words })
      view.dark = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim().startsWith('#f')
      const sharp = Math.min(devicePixelRatio || 1, 2)
      e.width = Math.round(o!.width * sharp)
      e.height = Math.round(o!.height * sharp)
      sky.fit(view)
      sky.draw(view, time, 0)
    }
    let frame = 0
    let last = 0
    let slow = 0
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop)
      const took = last ? now - last : 0
      last = now
      const passed = Math.min(took, 60) / 1_000
      time += passed
      sky.draw(view, time, passed)
      // A weak computer keeps the picture, and its strength for the rest of the page.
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
