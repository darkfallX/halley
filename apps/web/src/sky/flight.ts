import {
  ACESFilmicToneMapping,
  CatmullRomCurve3,
  Curve,
  DirectionalLight,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from 'three'
import { breath, makeCoin } from './coin.ts'
import { type Controls, clamp, ease, mix, still } from './controls.ts'
import { type Break, ROUND, SHORT_OF, breakAt, isRed, makeLaps } from './laps.ts'
import { type Picture, type Pictures, fetchPicture, fetchRest, wantsSharp } from './pictures.ts'
import { ORBIT, TAU, leaves, onRing, returns, road } from './road.ts'
import { type Gate, ROUTES, type Route, type RouteName, type Stop } from './routes.ts'
import { makeTrail } from './trail.ts'
import { day, makeLine, makeWorlds, paint, soft } from './worlds.ts'

const COIN = 0.46
const RING = 0.78
const OUT = new Vector3(0, 0, 1)
const RED = 0xff5a4d
/** So many milliseconds until a picture that did not come is asked for again. */
const PATIENCE = 15_000

class Circle extends Curve<Vector3> {
  override getPoint = (t: number) => onRing(t * TAU, ORBIT)
}
class Away extends Curve<Vector3> {
  override getPoint = (t: number) => road(mix(leaves, returns, t), new Vector3())
  override getPointAt = this.getPoint
}
type Ring = {
  gate: Gate
  stop: number
  nth: number
  far: number
  up: Vector3
  mesh: Mesh<TorusGeometry, MeshBasicMaterial>
  label: HTMLElement
}

/** Without a graphics card, the processor draws every point of the picture itself, and has no time left for the page. */
function drawnByProcessor(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const more = gl.getExtension('WEBGL_debug_renderer_info')
  const name = String(gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
  return /swiftshader|llvmpipe|softpipe|basic render|software/i.test(name)
}

/**
 * Flies the dollar and the camera. It reads `controls` on every frame and never writes to it.
 * Throws when the browser cannot draw in 3D. Gives back a function that stops everything.
 */
export async function takeOff(canvas: HTMLCanvasElement, labels: HTMLElement, controls: Controls, pictures: Pictures, onLost: () => void) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.autoClear = false
  // Nothing of the preparations below is for the visitor.
  canvas.style.opacity = '0'
  // Asking whether each program is fine makes the page wait for it. The development build still asks.
  renderer.debug.checkShaderErrors = import.meta.env.DEV
  canvas.addEventListener('webglcontextlost', onLost)

  const [scene, camera] = [new Scene(), new PerspectiveCamera(35, 1, 0.05, 2000)]
  const coin = await makeCoin(renderer, innerWidth > 820 ? 1024 : 512)
  const { earth, drift, air, moon, night, show } = makeWorlds()
  const [orbit, away] = [makeLine(new Circle(), 720, true), makeLine(new Away(), 700, false)]
  const trail = makeTrail()
  scene.add(earth, air, moon, night, orbit.line, away.line, trail.tail, trail.dust)

  // The dollar has a scene of its own that moves with the camera, so light always falls on the gold as in a studio.
  const [studio, eye, pose] = [new Scene(), camera.clone(), new Object3D()]
  const lamp = new DirectionalLight(0xfff0d6, 2.2)
  lamp.position.set(-4, 5, 6)
  studio.add(lamp, coin)
  coin.matrixAutoUpdate = eye.matrixAutoUpdate = false

  // ---- The route: its stops, its rings and the two smooth curves that the camera follows.
  let name: RouteName = controls.route
  let route: Route = ROUTES[name]
  let rings: Ring[] = []
  const laps = makeLaps()
  let [stands, looks] = [new CatmullRomCurve3(), new CatmullRomCurve3()]
  let [width, height, wide, sharp] = [1, 1, true, 1]
  const shape = new TorusGeometry(RING, 0.014, 10, 120)

  function views() {
    const list = route.stops.length > 1 ? route.stops : [route.stops[0]!, route.stops[0]!]
    const through = (from: number) =>
      new CatmullRomCurve3(
        list.map(s => new Vector3().fromArray(wide ? s.wide : s.slim, from)),
        false,
        'catmullrom',
        0.5,
      )
    ;[stands, looks] = [through(0), through(3)]
  }
  function setRoute(next: RouteName) {
    name = next
    route = ROUTES[next]
    laps.reset()
    for (const r of rings) {
      scene.remove(r.mesh)
      r.mesh.material.dispose()
      r.label.remove()
    }
    rings = route.stops.flatMap((stop, i) =>
      (stop.gates ?? []).map((gate, nth) => {
        const mesh = new Mesh(shape, new MeshBasicMaterial({ transparent: true, toneMapped: false }))
        const way = new Vector3()
        road(stop.far + gate.by, mesh.position, way)
        mesh.quaternion.setFromUnitVectors(OUT, way)
        scene.add(mesh)
        const label = document.createElement('div')
        label.className = 'ring-name'
        labels.append(label)
        return { gate, stop: i, nth, far: stop.far + gate.by, up: new Vector3(-way.y, way.x, 0), mesh, label }
      }),
    )
    views()
  }
  function resize() {
    ;[width, height] = [innerWidth, innerHeight]
    wide = width > 820
    renderer.setPixelRatio(Math.min(devicePixelRatio, wide ? 1.5 : 2) * sharp)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    trail.tall.value = height * renderer.getPixelRatio()
    views()
  }
  let mouse = { x: 0, y: 0 }
  const lean = { x: 0, y: 0 }
  const point = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') mouse = { x: e.clientX / innerWidth - 0.5, y: e.clientY / innerHeight - 0.5 }
  }
  addEventListener('resize', resize)
  addEventListener('pointermove', point)
  setRoute(name)
  resize()

  let over = false
  /** Puts pictures on the graphics card one by one, each when `ready` says so, and then shows them all at once. */
  async function add(names: Picture[], from: Pictures, ready: () => Promise<unknown>) {
    const textures = await Promise.all(names.map(async one => paint(one, await from[one]!)))
    for (const texture of textures) {
      await ready()
      if (over) return
      renderer.initTexture(texture)
    }
    await ready()
    textures.forEach((texture, i) => show(names[i]!, texture))
  }

  // Prepare and draw everything once now, so that nothing has to be prepared in mid-flight.
  await Promise.all([renderer.compileAsync(scene, camera), renderer.compileAsync(studio, eye)])
  // Most visitors never fly on to the Moon, so it comes later. Somebody who starts there waits for it.
  if (name === 'story' && controls.aim() > 3 && controls.aim() < 5) pictures.moon ??= fetchPicture('moon')
  const have = new Set(Object.keys(pictures) as Picture[])
  for (const one of have) await add([one], pictures, breath)
  await breath()
  scene.traverse(thing => ((thing.userData.culled = thing.frustumCulled), (thing.frustumCulled = false)))
  renderer.render(scene, camera)
  renderer.render(studio, eye)
  scene.traverse(thing => (thing.frustumCulled = thing.userData.culled as boolean))

  // ---- Everything that changes from frame to frame.
  // Without motion, the sky jumps to where it should be. For those who ask for that, and for computers that cannot keep up.
  const noCard = drawnByProcessor(renderer.getContext())
  let calm = still() || noCard
  const last = () => route.stops.length - 1
  let u = clamp(controls.aim(), 0, last())
  let [push, far, rush, flip, pace, clock, gap, blocked, size] = [0, route.stops[Math.round(u)]!.far, 0, 0, 1, 0, 0, 0, 1]
  // Only the front page opens with the coin flying in.
  let intro = calm || name !== 'story' || u > 0.02 || scrollY > 50 ? 1 : 0
  // The still picture leaves before this one comes in. Otherwise there would be two dollars for a moment.
  let [before, slow, frames, running, fade] = [performance.now(), 0, 0, 0, calm ? 1 : -1]
  let [drawn, drawnAt, rest, justDrew] = ['', 0, 0, false]
  const [at, way, up, baseAt, baseWay, baseUp, stand, look, spot] = Array.from({ length: 9 }, () => new Vector3()) as [
    Vector3,
    Vector3,
    Vector3,
    Vector3,
    Vector3,
    Vector3,
    Vector3,
    Vector3,
    Vector3,
  ]
  const upFrom = (w: Vector3, into: Vector3) => into.set(-w.y, w.x, 0)

  // Moments in which nothing moves. Putting a large picture on the graphics card then goes unnoticed.
  let waiting: (() => void)[] = []
  const quiet = () => new Promise<void>(done => waiting.push(done))
  /** After take-off: the pictures the first view did not need, and sharper ones where they are worth it. */
  async function fetchMore(names: Picture[], sharp = false) {
    await add(names, Object.fromEntries(names.map(one => [one, fetchPicture(one, sharp)])), sharp ? quiet : breath)
    for (const one of names) have.add(one)
    if (sharp && !calm) soft.value = 1
    drawn = ''
    awake()
  }
  let [isSharp, askAgain] = [false, 0]
  async function sharper() {
    await quiet()
    const line = (navigator as { connection?: { saveData?: boolean } }).connection
    return (isSharp = wantsSharp(innerWidth, line, sharp === 1 && !noCard))
  }
  const missing = (error: unknown) => console.warn('The sky stays as it is:', error)

  /** Draws less finely on a computer that cannot keep up. If that does not help, it stops moving by itself. */
  function easeOff(took: number) {
    slow += took
    if (++frames < 90 && slow < 3) return
    const each = slow / frames
    slow = frames = 0
    if (each > 0.03 && sharp > 0.5) {
      sharp = each > 0.1 ? 0.5 : Math.max(0.5, sharp * 0.8)
      resize()
    } else if (each > 0.12) {
      // Few pictures from here on, so each can be sharp again.
      calm = true
      ;[intro, flip, sharp] = [1, 0, 1]
      resize()
    }
  }
  /** Without motion, a picture is only drawn when it would be a different one, and never so often that the page has to wait. */
  function worthDrawing(now: number, took: number) {
    if (justDrew) rest = took > 0.1 ? Math.min(4_000, took * 3_000) : 0
    justDrew = false
    const { route, theme, stopped, at, blocked, coin, names } = controls
    const view = JSON.stringify([route, controls.aim().toFixed(3), theme, stopped, at, blocked, coin, names, width, height, scrollY < 140])
    const age = now - drawnAt
    if (age < rest || (view === drawn && age < 4_000)) return false
    ;[drawn, drawnAt, justDrew] = [view, now, true]
    return true
  }
  // Nothing is drawn in a tab nobody looks at. That is not slowness.
  const awake = () => {
    before = performance.now()
    slow = frames = 0
  }
  document.addEventListener('visibilitychange', awake)

  function frame(now: number) {
    running = requestAnimationFrame(frame)
    const took = (now - before) / 1000
    const dt = Math.min(0.05, took)
    before = now
    if (waiting.length && intro === 1 && fade === 1 && Math.abs(push) < 0.01 && (!controls.laps || calm || laps.by > 15)) {
      waiting.forEach(done => done())
      waiting = []
    }
    if (calm ? !worthDrawing(now, took) : easeOff(took)) return

    // Changing route: fade out, move, fade in.
    if (controls.route !== name) {
      fade = calm ? 0 : Math.max(0, fade - dt * 5)
      if (fade === 0) {
        setRoute(controls.route)
        u = clamp(controls.aim(), 0, last())
        ;[push, far, rush, gap, blocked, intro] = [0, route.stops[Math.round(u)]!.far, 0, 0, 0, 1]
        if (calm) fade = 1
      }
    } else fade = calm ? 1 : Math.min(1, fade + (fade < 0 ? Math.min(0.25, took) : dt) * 2.5)
    canvas.style.opacity = String(Math.max(0, fade))

    // A soft spring: it starts slowly, swings through and settles.
    const goal = clamp(controls.aim(), 0, last())
    if (calm) [u, push] = [goal, 0]
    else {
      push += ((goal - u) * 16 - push * 7.4) * dt
      u = clamp(u + push * dt, 0, last())
      if (fade > 0) intro = Math.min(1, intro + Math.min(0.25, took) / 3.2)
    }
    soft.value = calm ? 0 : Math.max(0, soft.value - dt)
    if (controls.theme === 'dark' && !have.has('lights') && now > askAgain) {
      askAgain = now + PATIENCE
      void fetchMore(['lights'], isSharp).catch(missing)
    }
    const near = (rate: number) => (calm ? 1 : 1 - Math.exp(-dt * rate))
    const broken = breakAt(route, Math.round(u), controls.at)
    // A dollar that flies rounds gets to the break by itself. Until then nothing stops.
    const rounds = !!route.round && (controls.laps || controls.at !== null || laps.by !== 0)
    if (rounds) {
      const to = controls.stopped && broken ? broken.by - SHORT_OF : controls.laps ? null : 0
      if (calm) laps.reset(to ?? 0)
      else laps.step(Math.min(0.25, took), to, Math.abs(stand.z) * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect)
    }
    const halted = controls.stopped && (!rounds || calm || (laps.left ?? 9) < 0.3)
    gap += ((halted ? 1 : 0) - gap) * near(4.3)
    blocked += ((controls.blocked ? 1 : 0) - blocked) * near(8)
    pace += ((halted ? 0 : 1) - pace) * near(3)
    if (!calm) clock += dt * pace

    const i = Math.min(Math.max(0, last() - 1), Math.floor(u))
    const [stop, next] = [route.stops[i]!, route.stops[Math.min(i + 1, last())]!]
    const f = u - i
    const between = (of: (s: Stop) => number) => mix(of(stop), of(next), f)
    const base = between(s => s.far)
    let goalFar = base
    if (broken && !rounds) goalFar += (broken.by - SHORT_OF) * ease(clamp(gap * 1.1)) * clamp(1 - Math.abs(u - broken.stop) * 2.2)
    const arrived = 1 - (1 - intro) ** 3
    goalFar -= (1 - arrived) * 7
    rush = calm ? 0 : rush + (clamp(Math.abs(goalFar - far) / Math.max(dt, 0.001) / 22) - rush) * 0.12
    far = goalFar

    // When the dollar stops, the world under it stops too.
    earth.rotation.z = clock * 0.016 + ease(clamp(between(s => (s.spin ? 1 : 0)))) * 2.05
    moon.rotation.z = clock * 0.03
    drift.value = clock * 0.0006
    // The camera lets the dollar fly its rounds and waits for it, so the words over the sky stay easy to read.
    const flown = far + laps.by
    road(flown, at, way)
    upFrom(way, up)

    // The camera hangs on the road, not on the dollar, so a dollar that stops is left where it stopped.
    road(base, baseAt, baseWay)
    if (intro < 1) [baseAt, baseWay].forEach((v, k) => v.copy(k ? way : at))
    upFrom(baseWay, baseUp)
    const along = last() ? u / last() : 0
    stands.getPoint(along, stand)
    looks.getPoint(along, look)
    if (intro < 1) {
      stand.lerp(spot.set(-2.6, 0.5, 1.7), 1 - arrived)
      look.lerp(spot.set(1, 0.1, 0), 1 - arrived)
    }
    if (!calm) {
      lean.x += (mouse.x - lean.x) * 0.04
      lean.y += (mouse.y - lean.y) * 0.04
      stand.x += lean.x * 0.9 + Math.sin(now / 3100) * 0.1
      stand.y += Math.sin(now / 2300) * 0.05 - lean.y * 0.5
    }
    if (stand.length() < 2.3) stand.setLength(2.3)
    stand.y = Math.max(stand.y, 0.3)
    const inWorld = (from: Vector3, into: Vector3) =>
      into.copy(baseAt).addScaledVector(baseWay, from.x).addScaledVector(baseUp, from.y).addScaledVector(OUT, from.z)
    inWorld(stand, camera.position)
    camera.up.copy(baseUp)
    camera.lookAt(inWorld(look, spot))
    camera.rotateZ(clamp(-push * 0.16, -0.3, 0.3) * (stand.z < 0 ? -1 : 1))
    camera.fov = (wide ? 35 : 40) + rush * 20
    camera.setViewOffset(width, height, 0, -height * (wide ? route.drop.wide : route.drop.slim), width, height)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    // The dollar faces you, sways, and turns right over whenever you move.
    size += (between(s => s.coin ?? 1) * controls.coin - size) * near(7)
    flip += push * dt * 2.6
    flip += (Math.round(flip / TAU) * TAU - flip) * Math.min(1, dt * 1.6) * (1 - clamp(Math.abs(push) * 2))
    pose.position.copy(at).addScaledVector(up, calm ? 0 : Math.sin(now / 1300) * 0.03 * pace)
    pose.up.copy(up)
    pose.lookAt(route.facesRoad ? spot.copy(pose.position).addScaledVector(way, -4).lerp(camera.position, 0.18) : camera.position)
    pose.rotateX(route.facesRoad ? 0 : 0.1)
    pose.rotateY((calm ? 0.38 : Math.sin(clock * 0.8) * (route.facesRoad ? 0.12 : 0.62)) + flip)
    pose.rotateZ(gap * -0.35)
    pose.scale.setScalar(COIN * size)
    pose.updateMatrix()
    coin.matrix.multiplyMatrices(camera.matrixWorldInverse, pose.matrix)
    eye.projectionMatrix.copy(camera.projectionMatrix)
    eye.projectionMatrixInverse.copy(camera.projectionMatrixInverse)
    trail.draw({
      far: flown,
      eye: camera.position,
      up,
      radius: COIN * Math.min(size, 1.3),
      long: (4.6 + rush * 9) * Math.min(size, 1.3) * mix(0.35, 1, pace),
      clock,
    })

    lineUp(now, u, broken, !rounds || calm || (laps.left ?? ROUND) < 12)
    renderer.clear()
    renderer.render(scene, camera)
    renderer.render(studio, eye)
  }

  /** Colours, thickness and names of the lines and rings. */
  function lineUp(now: number, u: number, broken: Break | null, close: boolean) {
    const dark = controls.theme === 'dark'
    const ink = dark ? 0xffffff : 0x223047
    day.value = dark ? 0 : 1
    night.visible = dark
    renderer.toneMappingExposure = dark ? 1.05 : 1.12
    const thick = ((wide ? 1 : 1.2) / height) * Math.tan((camera.fov * Math.PI) / 360) * 2
    for (const { uniforms } of [orbit, away]) {
      uniforms.colour.value.set(dark ? 0xeaf4ff : 0x223047)
      uniforms.width.value = thick
    }
    orbit.uniforms.strength.value = dark ? 0.72 : 0.8
    const travelling = name === 'story' ? 1 - clamp((Math.abs(u - 4) - 0.75) * 4) : 0
    away.uniforms.strength.value = travelling * 0.7
    away.line.visible = travelling > 0.01

    if (broken) {
      road(route.stops[broken.stop]!.far + broken.by, spot)
      orbit.uniforms.cut.value.set((Math.atan2(spot.x, spot.y) / TAU + 1) % 1, 0.0125 * gap)
    } else orbit.uniforms.cut.value.y = 0
    for (const r of rings) {
      // Where the coin is measured against the ring, the ring stays in view behind it.
      const shown = route.facesRoad ? 1 : clamp(1.35 - Math.abs(u - r.stop) * 1.9)
      // It turns red as the dollar comes near it, and never while the dollar still flies through.
      const bad = isRed(r, broken, { stopped: controls.stopped, close, blocked: blocked > 0.5 })
      r.mesh.visible = shown > 0.01
      r.mesh.material.opacity = shown * (bad ? 1 : 0.85)
      r.mesh.material.color.set(bad ? RED : ink)
      r.mesh.scale.setScalar((r.gate.size ?? 1) * (bad && !calm ? 1 + Math.sin(now / 260) * 0.03 : 1))
      const text = controls.names[r.stop]?.[r.nth] ?? ''
      if (r.label.textContent !== text) r.label.textContent = text
      r.label.classList.toggle('bad', bad)
      // On the working pages, sheets slide over the sky, and a name showing between them would confuse.
      place(r, shown > 0.75 && text !== '' && (name === 'story' || scrollY < 140))
    }
  }
  function place({ label, mesh, up, gate, stop }: Ring, wanted: boolean) {
    const reach = (gate.below ? -1.2 : 1.3) * Math.max(0.9, gate.size ?? 1)
    spot.copy(mesh.position).addScaledVector(up, reach).project(camera)
    const [x, y] = [((spot.x + 1) / 2) * width, ((1 - spot.y) / 2) * height]
    // The box of the words can be taller than they are, so the last of them counts.
    const words = controls.words(stop)
    const ceiling = gate.below ? 0 : ((words?.lastElementChild ?? words)?.getBoundingClientRect().bottom ?? 0)
    const shown = wanted && fade > 0.9 && spot.z < 1 && Math.abs(spot.x) < 0.97 && Math.abs(spot.y) < 0.9 && y + 2 > ceiling
    label.style.opacity = shown ? '1' : '0'
    if (shown)
      label.style.transform = `translate(${clamp(x, label.offsetWidth / 2 + 12, width - label.offsetWidth / 2 - 12)}px, ${y}px) translate(-50%, 0)`
  }

  // For the page checks, which count what a visitor had to wait for.
  performance.mark('take-off')
  running = requestAnimationFrame(frame)
  void fetchRest({ have, more: fetchMore, sharper, pause: () => new Promise(done => setTimeout(done, PATIENCE)), missing })
  return () => {
    over = true
    cancelAnimationFrame(running)
    removeEventListener('resize', resize)
    removeEventListener('pointermove', point)
    document.removeEventListener('visibilitychange', awake)
    canvas.removeEventListener('webglcontextlost', onLost)
    labels.replaceChildren()
    renderer.dispose()
  }
}
