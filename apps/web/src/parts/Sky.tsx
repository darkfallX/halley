import { useEffect, useRef } from 'react'
import { isCalm } from '../lib/motion.ts'

export type Look = 'float' | 'wash'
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

/** Small pieces without weight, around the mouse. They all lean away from it, and swell as slow waves go through them. */
function float(c: CanvasRenderingContext2D): Painter {
  const at = { x: 0, y: 0, here: false, near: 0 }
  return ({ w, h, x, y, r, words, mouse, dark }, time, passed) => {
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
    const step = small ? 19 : 25
    const reach = small ? r * 2.7 : Math.min(760, w * 0.47)
    const [left, right] = [Math.max(0, Math.floor((at.x - reach) / step)), Math.min(w / step, Math.ceil((at.x + reach) / step))]
    const [up, down] = [Math.max(0, Math.floor((at.y - reach) / step)), Math.min(h / step, Math.ceil((at.y + reach) / step))]
    c.lineCap = 'round'
    for (let row = up; row <= down; row++)
      for (let col = left; col <= right; col++) {
        const n = row * 211 + col
        const [a, b] = [chance(n), chance(n + 7_919)]
        let px = (col + 0.12 + a * 0.76) * step + Math.sin(time * 0.6 + a * 6.3) * 3.5
        let py = (row + 0.12 + b * 0.76) * step + Math.cos(time * 0.5 + b * 6.3) * 3.5
        const [dx, dy] = [px - at.x, py - at.y]
        const far = Math.hypot(dx, dy) || 1
        const [ux, uy] = [dx / far, dy / far]
        // Room around the mouse, then most of them, then fewer and fewer.
        const push = (small ? 26 : 46) * Math.exp(-((far / (small ? 70 : 120)) ** 2))
        px += ux * push
        py += uy * push
        const around = smooth((far + push - (small ? 24 : 50)) / (small ? 60 : 120)) * (1 - smooth((far - reach * 0.3) / (reach * 0.7)))
        if (around < 0.03) continue
        const angle = Math.atan2(dy, dx)
        const wave = 0.5 + 0.5 * Math.sin(far * 0.021 - time * 1.25 + Math.sin(angle * 3 + time * 0.3) * 1.1)
        const clear =
          smooth((Math.hypot(px - x, py - y) - r * 1.04) / 34) *
          Math.max(smooth((Math.abs(px - x) - words.half) / 40), smooth((words.top - 8 - py) / 24)) *
          smooth((h - py) / 90) *
          smooth((py - 64) / 60)
        const size = around * clear * (0.25 + 0.75 * wave)
        if (size < 0.04) continue
        const long = size * (1.2 + a * 3.4)
        const golden = b < 0.62
        c.globalAlpha = Math.min(1, size * 1.5) * (golden ? 1 : dark ? 0.55 : 0.42)
        c.strokeStyle = golden ? '#ffb800' : dark ? '#f6f7f9' : '#0a0d14'
        c.lineWidth = 1 + size * 2.1
        c.beginPath()
        c.moveTo(px - ux * long, py - uy * long)
        c.lineTo(px + ux * long, py + uy * long)
        c.stroke()
      }
    c.globalAlpha = 1
  }
}

const POINT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'
/** A quiet sky: warm light that drifts, with fine grain, and squares of light that come and go at two corners. */
const WASH = `precision highp float;
uniform vec2 size,mouse;uniform float time,dark,k;
float rnd(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*43.7);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
return mix(mix(rnd(i),rnd(i+vec2(1,0)),f.x),mix(rnd(i+vec2(0,1)),rnd(i+vec2(1,1)),f.x),f.y);}
void main(){
vec2 g=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y),u=g/size;
float wide=size.x/size.y;vec2 q=vec2(u.x*min(wide,1.7),u.y);
vec2 m=vec2(mouse.x/size.x*min(wide,1.7),mouse.y/size.y);
float s=time*.05;
q+=.22*vec2(noise(q*1.3+s)-.5,noise(q*1.2-s+7.)-.5)+(m-q)*.10*exp(-dot(q-m,q-m)*3.);
float x=q.x/min(wide,1.7);
float a=smoothstep(.15,1.05,x*.72+q.y*.42+.30*noise(q*1.1+vec2(s*1.3,-s)));
float b=smoothstep(.55,1.25,x*.5+q.y*.75+.35*noise(q*1.4-vec2(s,s*.7)+3.));
float light=smoothstep(.75,0.,distance(q,vec2(min(wide,1.7)*.1,.42)));
vec3 day=mix(vec3(1.,.985,.94),vec3(1.,.945,.79),a);day=mix(day,vec3(1.,.855,.56),b*.5);day=mix(day,vec3(1.),light*.75);
vec3 night=mix(vec3(.031,.035,.047),vec3(.125,.09,.03),a*.8);night=mix(night,vec3(.30,.20,.03),b*.5);
vec3 c=mix(day,night,dark);
vec2 cell=floor(g/(9.*k)),in_=fract(g/(9.*k))-.5;
float corner=max(smoothstep(.62,1.1,u.x+(1.-u.y)*.62-.4),smoothstep(.55,1.05,(1.-u.x)*.8+u.y*.8-.45));
float on=smoothstep(.45,.95,noise(cell*.16+vec2(time*.22,-time*.16)))*corner*(.55+.45*rnd(cell));
c+=on*(1.-smoothstep(.16,.24,length(in_)))*mix(.42,.10,dark)*mix(vec3(1.),vec3(1.,.75,.2),dark);
c+=(rnd(g)-.5)*mix(.035,.03,dark);
gl_FragColor=vec4(c,1.);}`
function wash(canvas: HTMLCanvasElement): Painter | null {
  const g = canvas.getContext('webgl', { antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true })
  const program = g?.createProgram()
  if (!g || !program) return null
  for (const [kind, text] of [
    [g.VERTEX_SHADER, POINT],
    [g.FRAGMENT_SHADER, WASH],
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
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer())
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW)
  const p = g.getAttribLocation(program, 'p')
  g.enableVertexAttribArray(p)
  g.vertexAttribPointer(p, 2, g.FLOAT, false, 0, 0)
  const at = Object.fromEntries(['size', 'mouse', 'time', 'dark', 'k'].map(n => [n, g.getUniformLocation(program, n)]))
  const seen = { x: 0, y: 0 }
  return ({ w, x, y, mouse, dark }, time, passed) => {
    const k = canvas.width / w
    const follow = 1 - Math.exp(-passed * 1.6)
    seen.x += ((mouse?.x ?? x) - seen.x) * follow
    seen.y += ((mouse?.y ?? y) - seen.y) * follow
    g.viewport(0, 0, canvas.width, canvas.height)
    g.uniform2f(at.size!, canvas.width, canvas.height)
    g.uniform2f(at.mouse!, seen.x * k, seen.y * k)
    g.uniform1f(at.time!, time)
    g.uniform1f(at.dark!, dark ? 1 : 0)
    g.uniform1f(at.k!, k)
    g.drawArrays(g.TRIANGLES, 0, 3)
  }
}

/** What lies behind the first screen. Only a decoration: it says nothing that is not also said in words. */
export function Sky({ look }: { look: Look }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const e = canvas.current!
    const box = e.closest('section')!
    const c = look === 'float' ? e.getContext('2d') : null
    const draw = look === 'wash' ? wash(e) : c && float(c)
    if (!draw) return
    const view: View = { w: 0, h: 0, x: 0, y: 0, r: 0, words: { top: 0, half: 0 }, mouse: null, dark: false }
    let calm = isCalm()
    let time = 4
    const paint = (passed: number) => {
      c?.clearRect(0, 0, view.w, view.h)
      draw(view, time, passed)
    }
    const measure = () => {
      const [o, ring, below] = [e, box.querySelector('.ring')!, box.querySelector('.below')!].map(b => b.getBoundingClientRect())
      const r = ring!.width / 2
      const words = { top: below!.top - o!.top, half: Math.min(below!.width / 2, 190) }
      Object.assign(view, { w: o!.width, h: o!.height, r, x: ring!.left - o!.left + r, y: ring!.top - o!.top + r, words })
      view.dark = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim().startsWith('#f')
      const sharp = Math.min(devicePixelRatio || 1, look === 'float' ? 2 : 1)
      e.width = Math.round(o!.width * sharp)
      e.height = Math.round(o!.height * sharp)
      c?.setTransform(sharp, 0, 0, sharp, 0, 0)
      paint(0)
    }
    let frame = 0
    let last = 0
    let slow = 0
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop)
      const took = last ? now - last : 0
      last = now
      time += Math.min(took, 60) / 1_000
      paint(Math.min(took, 60) / 1_000)
      // A weak computer keeps the picture, and its strength for the rest of the page.
      slow = took > 70 && took < 1_000 ? slow + 1 : Math.max(0, slow - 0.2)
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
  }, [look])
  return (
    <div className="sky" aria-hidden="true">
      <canvas key={look} className={look} ref={canvas} />
    </div>
  )
}
