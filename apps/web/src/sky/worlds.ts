import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DataTexture,
  type Curve,
  Group,
  Mesh,
  Points,
  PointsMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Texture,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three'
import type { Picture } from './pictures.ts'
import { EARTH, MOON, MOON_AT } from './road.ts'

export const SUN = new Vector3(0.93, -0.29, 0.02).normalize()
const FINISH = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'
const WORLD = `varying vec3 w, n; varying vec2 v;
void main() {
  v = uv;
  w = (modelMatrix * vec4(position, 1.)).xyz;
  n = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
}`

/** 1 in the light theme, where the whole Earth is lit. 0 in the dark one, with a real day and night. */
export const day = { value: 0 }

/** How much the sharper pictures are still softened, so that they come in gently. Counted in halvings of their size. */
export const soft = { value: 0 }

export function paint(name: Picture, bitmap: ImageBitmap): Texture {
  const t = new Texture(bitmap)
  t.flipY = false
  t.needsUpdate = true
  // Clouds are not a colour. They only say how much there is of them.
  if (name !== 'clouds') t.colorSpace = SRGBColorSpace
  t.anisotropy = 8
  t.wrapS = RepeatWrapping
  return t
}
/** Stands in for a picture that is still on its way. */
function plain(red: number, green: number, blue: number): { value: Texture } {
  const t = new DataTexture(new Uint8Array([red, green, blue, 255]), 1, 1)
  t.colorSpace = SRGBColorSpace
  t.needsUpdate = true
  return { value: t }
}

function makeEarth() {
  const drift = { value: 0 }
  const paint = { earth: plain(58, 68, 84), clouds: plain(0, 0, 0), lights: plain(0, 0, 0) }
  const material = new ShaderMaterial({
    uniforms: { ground: paint.earth, lights: paint.lights, clouds: paint.clouds, sun: { value: SUN }, drift, day, soft },
    vertexShader: WORLD,
    fragmentShader: `uniform sampler2D ground, lights, clouds; uniform vec3 sun; uniform float drift, day, soft; varying vec3 w, n; varying vec2 v;
void main() {
  vec3 up = normalize(n), eye = normalize(cameraPosition - w);
  float height = dot(up, sun), lit = mix(smoothstep(-.12, .42, height), .92, day);
  vec2 sky = v + vec2(drift, 0.);
  float cloud = smoothstep(.12, .85, texture2D(clouds, sky, soft).r), shadow = smoothstep(.12, .85, texture2D(clouds, sky + vec2(.0016, .0011), soft).r);
  vec3 land = pow(texture2D(ground, v, soft).rgb, vec3(.86)) * 1.25;
  float sea = smoothstep(0., .06, land.b - land.r * 1.25);
  land = mix(land, vec3(.004, .028, .085) + land * .42, sea) * (1. - shadow * .42);
  float glint = pow(max(dot(up, normalize(sun + eye)), 0.), 70.) * sea * (1. - cloud) * lit;
  land += vec3(1., .86, .66) * glint * 1.1 * (1. - day * .5);
  vec3 dusk = mix(vec3(1., .52, .28), vec3(1.), smoothstep(-.02, .36, mix(height, 1., day)));
  land = mix(land, vec3(.96, .98, 1.), cloud * .9) * dusk;
  vec3 c = land * lit * 1.02 + (land * vec3(.06, .085, .15) + vec3(.003, .006, .014)) * (1. - lit);
  c += vec3(1., .9, .74) * pow(texture2D(lights, v, soft).r, 2.1) * (1. - smoothstep(-.12, .1, height)) * (1. - cloud * .85) * 2.1 * (1. - day);
  c += vec3(.2, .5, 1.) * pow(1. - max(dot(up, eye), 0.), 3.2) * (.05 + lit) * .5;
  gl_FragColor = vec4(c, 1.);${FINISH}`,
  })
  const globe = new Mesh(new SphereGeometry(EARTH, 160, 120), material)
  globe.rotation.y = -1.35
  const tilt = new Group()
  tilt.rotation.x = -0.62
  tilt.add(globe)
  const earth = new Group()
  earth.add(tilt)
  return { earth, drift, paint }
}

/** The thin edge of air, blue by day and copper where the sun is low. */
function makeAir() {
  return new Mesh(
    new SphereGeometry(EARTH * 1.13, 96, 64),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: BackSide,
      uniforms: { sun: { value: SUN }, day },
      vertexShader: WORLD,
      fragmentShader: `uniform vec3 sun; uniform float day; varying vec3 w;
void main() {
  vec3 way = normalize(w - cameraPosition), near = cameraPosition + way * max(0., -dot(cameraPosition, way));
  float high = (length(near) - ${EARTH.toFixed(1)}) / .2, height = dot(normalize(near), sun);
  float lit = mix(smoothstep(-.42, .3, height), .75, day);
  vec3 c = mix(vec3(1., .5, .24), vec3(.16, .46, 1.), smoothstep(-.22, .2, mix(height, 1., day)));
  gl_FragColor = vec4(c * .9, exp(-max(high, 0.)) * lit * .9);${FINISH}`,
    }),
  )
}

/** The picture of the Moon is small, so fine grain is added up close. */
function makeMoon() {
  // Until its picture is there, the Moon is as grey as it is on average.
  const ground = plain(191, 186, 183)
  const globe = new Mesh(
    new SphereGeometry(MOON, 128, 96),
    new ShaderMaterial({
      uniforms: { ground, sun: { value: new Vector3(0.75, -0.55, 0.3).normalize() }, day },
      vertexShader: WORLD,
      fragmentShader: `uniform sampler2D ground; uniform vec3 sun; uniform float day; varying vec3 n; varying vec2 v;
float dice(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float grain(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(dice(i), dice(i + vec2(1, 0)), f.x), mix(dice(i + vec2(0, 1)), dice(i + 1.), f.x), f.y); }
void main() {
  vec2 p = v * vec2(420., 210.);
  float rough = grain(p) * .5 + grain(p * 2.3) * .3 + grain(p * 5.1) * .2;
  float lit = mix(smoothstep(-.12, 1.05, dot(normalize(n), sun)), .9, day);
  gl_FragColor = vec4(pow(texture2D(ground, v).rgb, vec3(1.9)) * (.78 + rough * .85) * (.02 + lit), 1.);${FINISH}`,
    }),
  )
  globe.rotation.set(1.1, -1.3, 0)
  const moon = new Group()
  moon.position.copy(MOON_AT)
  moon.add(globe)
  return { moon, paint: ground }
}

function glow(stops: [number, string][]) {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  const round = g.createRadialGradient(128, 128, 0, 128, 128, 128)
  for (const [at, colour] of stops) round.addColorStop(at, colour)
  g.fillStyle = round
  g.fillRect(0, 0, 256, 256)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

/** Stars and the Sun. Hidden in the light theme. */
function makeNight() {
  const night = new Group()
  const map = glow([
    [0, '#fff'],
    [0.35, '#fff'],
    [1, '#fff0'],
  ])
  for (const [count, size, opacity] of [
    [1500, 1.7, 0.6],
    [170, 3, 0.95],
  ] as const) {
    const places = new Float32Array(count * 3)
    for (let i = 0; i < count; i++)
      new Vector3()
        .randomDirection()
        .multiplyScalar(900)
        .toArray(places, i * 3)
    const shape = new BufferGeometry()
    shape.setAttribute('position', new BufferAttribute(places, 3))
    night.add(
      new Points(
        shape,
        new PointsMaterial({ size, sizeAttenuation: false, map, transparent: true, opacity, color: 0xe6eeff, depthWrite: false }),
      ),
    )
  }
  const halo = glow([
    [0, 'rgba(255,246,226,.85)'],
    [0.08, 'rgba(255,226,180,.42)'],
    [0.3, 'rgba(255,190,120,.12)'],
    [1, 'rgba(255,160,90,0)'],
  ])
  const disc = glow([
    [0, '#ffffff'],
    [0.42, '#fffaf0'],
    [0.6, 'rgba(255,240,214,.5)'],
    [1, 'rgba(255,220,170,0)'],
  ])
  for (const [size, face] of [
    [330, halo],
    [62, disc],
  ] as const) {
    const sun = new Sprite(
      new SpriteMaterial({ map: face, transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false }),
    )
    sun.position.copy(SUN).multiplyScalar(800)
    sun.scale.setScalar(size)
    night.add(sun)
  }
  return night
}

/** A line that looks equally thick from any distance. `cut` takes out a piece: where it is and how wide, both from 0 to 1. */
export function makeLine(curve: Curve<Vector3>, steps: number, closed: boolean) {
  const thin = 0.01
  const uniforms = { colour: { value: new Color() }, strength: { value: 0.8 }, width: { value: 0.001 }, cut: { value: new Vector2(-9, 0) } }
  const line = new Mesh(
    new TubeGeometry(curve, steps, thin, 5, closed),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms,
      vertexShader: `uniform float width; varying float t, z;
void main() {
  t = uv.x;
  vec3 middle = position - normal * ${thin};
  z = -(modelViewMatrix * vec4(middle, 1.)).z;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(middle + normal * max(z, .6) * width, 1.);
}`,
      fragmentShader: `uniform vec3 colour; uniform vec2 cut; uniform float strength; varying float t, z;
void main() {
  float d = abs(t - cut.x);
  if (min(d, 1. - d) < cut.y) discard;
  gl_FragColor = vec4(colour, strength * smoothstep(.4, 3., z) * (1. - smoothstep(26., 60., z) * .6));
}`,
    }),
  )
  return { line, uniforms }
}

/** Builds everything that is not the dollar. Until a picture is shown, a plain colour stands in for it. */
export function makeWorlds() {
  const [{ earth, drift, paint }, { moon, paint: moonPaint }] = [makeEarth(), makeMoon()]
  const places = { ...paint, moon: moonPaint }
  return {
    ...{ earth, drift, air: makeAir(), moon, night: makeNight() },
    /** A picture in use cannot change its size, so a sharper one takes its place. */
    show(name: Picture, picture: Texture) {
      places[name].value.dispose()
      places[name].value = picture
    },
  }
}
