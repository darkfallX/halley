import { useEffect, useRef } from 'react'
import { isCalm } from '../lib/motion.ts'

const POINT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'
/** A comet as one wide stroke of a dry brush. It narrows towards its head, and it lives in the units of the ring. */
const BRUSH = `precision highp float;
uniform vec2 size,middle,mouse;uniform float r,time,near,tall;
float rnd(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
return mix(mix(rnd(i),rnd(i+vec2(1,0)),f.x),mix(rnd(i+vec2(0,1)),rnd(i+vec2(1,1)),f.x),f.y);}
void main(){
vec2 q=(vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)-middle)/r;
vec2 m=(mouse-middle)/r,d=q-m;
q+=d*near*.34*exp(-dot(d,d)*3.);
float a=mix(-.36,-.94,tall),wide=mix(size.x/r*1.24,4.7,tall);
q=mat2(cos(a),sin(a),-sin(a),cos(a))*q;
float t=q.x/wide+.5;
q.y+=mix(.3,.2,tall)*sin(q.x*.85+time*.16)+.1*sin(q.x*1.9-time*.11);
float v=q.y/mix(.07,mix(.84,.98,tall),smoothstep(1.02,.05,t));
float drawn=smoothstep(0.,.1,min(1.25,time*.62)-t+.05*noise(vec2(v*7.,3.)));
float hair=noise(vec2(v*6.5+4.,q.x*.42-time*.1))*.62+noise(vec2(v*19.,q.x*.7-time*.16))*.38;
float edge=1.-smoothstep(.6,1.,abs(v)+.42*(hair-.5));
float dry=smoothstep(.2,.52,hair+.4*smoothstep(0.,.7,t)-.02);
float ink=edge*dry*drawn*smoothstep(-.02,.2,t);
vec3 c=mix(vec3(1.,.82,.34),vec3(1.,.70,0.),smoothstep(.25,.75,hair));
gl_FragColor=vec4(c*ink,ink);}`

type View = { w: number; h: number; x: number; y: number; r: number; mouse: { x: number; y: number } | null }

/** Null where the browser cannot draw it. The page is whole without it. */
function comet(canvas: HTMLCanvasElement) {
  const g = canvas.getContext('webgl', { antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true })
  const program = g?.createProgram()
  if (!g || !program) return null
  for (const [kind, text] of [
    [g.VERTEX_SHADER, POINT],
    [g.FRAGMENT_SHADER, BRUSH],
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
  const at = Object.fromEntries(['size', 'middle', 'mouse', 'r', 'time', 'near', 'tall'].map(n => [n, g.getUniformLocation(program, n)]))
  const seen = { x: 0, y: 0, near: 0 }
  return ({ w, x, y, r, mouse }: View, time: number) => {
    const k = canvas.width / w
    if (mouse) {
      const follow = seen.near < 0.02 ? 1 : 0.1
      seen.x += (mouse.x - seen.x) * follow
      seen.y += (mouse.y - seen.y) * follow
    }
    seen.near += ((mouse ? 1 : 0) - seen.near) * 0.05
    g.viewport(0, 0, canvas.width, canvas.height)
    g.uniform2f(at.size!, canvas.width, canvas.height)
    g.uniform2f(at.middle!, x * k, y * k)
    g.uniform2f(at.mouse!, seen.x * k, seen.y * k)
    g.uniform1f(at.r!, r * k)
    g.uniform1f(at.time!, time)
    g.uniform1f(at.near!, seen.near)
    // On a phone or a tablet there is no room beside the ring, so the comet comes from above.
    g.uniform1f(at.tall!, w < 900 ? 1 : 0)
    g.drawArrays(g.TRIANGLES, 0, 3)
  }
}

/** Halley, behind the first screen. Only a decoration: it says nothing that is not also said in words. */
export function Sky() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const e = canvas.current!
    const box = e.closest('section')!
    const draw = comet(e)
    if (!draw) return
    const view: View = { w: 0, h: 0, x: 0, y: 0, r: 0, mouse: null }
    const calm = isCalm()
    let time = calm ? 60 : 0
    const measure = () => {
      const [o, ring] = [e.getBoundingClientRect(), box.querySelector('.ring')!.getBoundingClientRect()]
      const r = ring.width / 2
      Object.assign(view, { w: o.width, h: o.height, r, x: ring.left - o.left + r, y: ring.top - o.top + r })
      const sharp = Math.min(devicePixelRatio || 1, o.width < 700 ? 1.5 : 1)
      e.width = Math.round(o.width * sharp)
      e.height = Math.round(o.height * sharp)
      draw(view, time)
    }
    let frame = 0
    let last = 0
    let slow = 0
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop)
      if (now - last < 29) return
      const took = last ? now - last : 0
      last = now
      time += Math.min(took, 60) / 1_000
      draw(view, time)
      // A weak computer gets the finished picture, and keeps its strength for the rest of the page.
      slow = took > 90 && took < 1_000 ? slow + 1 : Math.max(0, slow - 0.2)
      if (slow < 12) return
      cancelAnimationFrame(frame)
      calmed = true
      draw(view, (time = 60))
    }
    let calmed = calm
    const go = (on: boolean) => {
      cancelAnimationFrame(frame)
      last = 0
      if (on && !calmed) frame = requestAnimationFrame(loop)
    }
    const size = new ResizeObserver(measure)
    size.observe(box)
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
