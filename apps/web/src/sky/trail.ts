import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, Points, ShaderMaterial, Vector3 } from 'three'
import { mix } from './controls.ts'
import { road } from './road.ts'

const PIECES = 90
const SPECKS = 240

/** The light the dollar leaves behind: a soft ribbon that always turns its flat side to you, and fine gold dust. */
export function makeTrail() {
  const [edges, across, joined] = [new Float32Array(PIECES * 6), new Float32Array(PIECES * 4), [] as number[]]
  for (let i = 0; i < PIECES; i++) {
    across.set([i / (PIECES - 1), 0, i / (PIECES - 1), 1], i * 4)
    if (i) joined.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2)
  }
  const ribbon = new BufferGeometry()
  ribbon.setAttribute('position', new BufferAttribute(edges, 3))
  ribbon.setAttribute('uv', new BufferAttribute(across, 2))
  ribbon.setIndex(joined)
  const time = { value: 0 }
  const tail = new Mesh(
    ribbon,
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: { time },
      vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform float time; varying vec2 v;
void main() {
  float y = abs(v.y * 2. - 1.), left = 1. - v.x;
  float soft = exp(-y * y * 3.4) * pow(left, 1.7) * (1. - y * y), core = exp(-y * y * 34.) * pow(left, 3.);
  soft *= .86 + .14 * sin(v.x * 34. - time * 7. + y * 3.);
  vec3 c = mix(vec3(1., .63, .16), vec3(1., .93, .72), clamp(core * 1.2 + left * left * .25, 0., 1.));
  gl_FragColor = vec4(c, clamp(soft * .62 + core * .6, 0., 1.) * smoothstep(0., .02, v.x));
}`,
    }),
  )

  const specks = Array.from({ length: SPECKS }, () => ({
    start: Math.random(),
    up: Math.random() - 0.5,
    side: Math.random() - 0.5,
    pace: 0.5 + Math.random(),
  }))
  const [places, strengths] = [new Float32Array(SPECKS * 3), new Float32Array(SPECKS)]
  const cloud = new BufferGeometry()
  cloud.setAttribute('position', new BufferAttribute(places, 3))
  cloud.setAttribute('strength', new BufferAttribute(strengths, 1))
  const tall = { value: 700 }
  const dust = new Points(
    cloud,
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { tall },
      vertexShader:
        'attribute float strength; varying float s; uniform float tall; void main() { s = strength; vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p; gl_PointSize = clamp(tall * .03 / -p.z, 1., 5.); }',
      fragmentShader:
        'varying float s; void main() { gl_FragColor = vec4(1., .82, .45, s * smoothstep(.5, .1, length(gl_PointCoord - .5))); }',
    }),
  )
  tail.frustumCulled = dust.frustumCulled = false

  const [at, way, wide, out] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(0, 0, 1)]
  function draw(o: { far: number; eye: Vector3; up: Vector3; radius: number; long: number; clock: number }) {
    for (let i = 0; i < PIECES; i++) {
      const t = i / (PIECES - 1)
      road(o.far - o.long * t - 0.02, at, way)
      wide.subVectors(o.eye, at).cross(way)
      if (wide.length() < 0.3) wide.copy(o.up)
      else wide.normalize()
      const half = o.radius * 0.98 * (1 - t) ** 0.62 * (1 - 0.25 * Math.sin(t * 3))
      at.addScaledVector(wide, half).toArray(edges, i * 6)
      at.addScaledVector(wide, -2 * half).toArray(edges, i * 6 + 3)
    }
    for (const [i, s] of specks.entries()) {
      const t = (s.start + o.clock * 0.09 * s.pace) % 1
      const spread = mix(0.5, 1.4, t) * (o.radius / 0.46)
      road(o.far - t * o.long * 1.5, at)
      at.addScaledVector(o.up, s.up * spread)
        .addScaledVector(out, s.side * spread)
        .toArray(places, i * 3)
      strengths[i] = (1 - t) ** 1.4 * 0.9 * Math.min(1, t * 14) * (0.6 + 0.4 * Math.sin(o.clock * 5 + i))
    }
    time.value = o.clock
    for (const part of [ribbon.getAttribute('position'), cloud.getAttribute('position'), cloud.getAttribute('strength')])
      part.needsUpdate = true
  }
  return { tail, dust, tall, draw }
}
