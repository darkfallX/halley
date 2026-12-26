import {
  BackSide,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  PlaneGeometry,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  type WebGLRenderer,
} from 'three'

/** Lets the page answer the visitor between two heavy pieces of work. */
export const breath = () => new Promise(done => setTimeout(done))

/** The faces are drawn on a square this wide, whatever the size of the picture that comes out. */
const N = 1024
const MIDDLE = N / 2
const canvas = (fine: number) => {
  const c = document.createElement('canvas')
  c.width = c.height = fine
  return c
}
const pen = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!

/** A face drawn as height: white stands up from the metal, black is sunk into it. */
function relief(back: boolean, fine: number) {
  const drawn = canvas(fine)
  const p = pen(drawn)
  p.scale(fine / N, fine / N)
  const dot = (x: number, y: number, r: number) => {
    p.beginPath()
    p.arc(x, y, r, 0, 7)
    p.fill()
  }
  const bowl = p.createRadialGradient(MIDDLE, MIDDLE, 60, MIDDLE, MIDDLE, MIDDLE)
  bowl.addColorStop(0, '#5c5c5c')
  bowl.addColorStop(0.8, '#474747')
  bowl.addColorStop(1, '#404040')
  p.fillStyle = bowl
  p.fillRect(0, 0, N, N)
  p.fillStyle = p.strokeStyle = '#c4c4c4'
  for (let i = 0; i < 120; i++) dot(MIDDLE + Math.cos((i / 60) * Math.PI) * 478, MIDDLE + Math.sin((i / 60) * Math.PI) * 478, 6.5)

  p.font = '800 62px Nunito, sans-serif'
  p.textAlign = 'center'
  p.textBaseline = 'middle'
  const around = (text: string, middle: number, turn: 1 | -1) => {
    const widths = [...text].map(letter => p.measureText(letter).width + 9)
    let far = -widths.reduce((a, b) => a + b, 0) / 2
    for (const [i, letter] of [...text].entries()) {
      const angle = middle + (turn * (far + widths[i]! / 2)) / 408
      p.save()
      p.translate(MIDDLE + Math.cos(angle) * 412, MIDDLE + Math.sin(angle) * 412)
      p.rotate(angle + (turn * Math.PI) / 2)
      p.fillText(letter, 0, 0)
      p.restore()
      far += widths[i]!
    }
  }
  around('HALLEY', -Math.PI / 2, 1)
  around('ONE TEST DOLLAR', Math.PI / 2, -1)
  for (const angle of [Math.PI * 1.03, -Math.PI * 0.03]) dot(MIDDLE + Math.cos(angle) * 412, MIDDLE + Math.sin(angle) * 412, 10)

  if (back) {
    // Its orbit, with a star at one end.
    p.save()
    p.translate(MIDDLE, MIDDLE)
    p.rotate(-0.42)
    p.lineWidth = 17
    p.beginPath()
    p.ellipse(0, 0, 272, 128, 0, 0, 7)
    p.stroke()
    p.fillStyle = '#e6e6e6'
    dot(88, 0, 58)
    dot(-196, -88, 36)
    p.restore()
  } else {
    p.fillStyle = '#e6e6e6'
    p.font = '800 640px Nunito, sans-serif'
    const box = p.measureText('$')
    p.fillText('$', MIDDLE, MIDDLE + (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2)
  }
  const soft = pen(canvas(fine))
  soft.filter = `blur(${(3.4 * fine) / N}px)`
  soft.drawImage(drawn, 0, 0)
  return soft.getImageData(0, 0, fine, fine).data
}

/** Turns height into slopes for the light to catch, and makes low places a little darker, as on a coin that was handled. */
async function maps(back: boolean, fine: number) {
  const height = relief(back, fine)
  await breath()
  const [slopes, colours] = [pen(canvas(fine)), pen(canvas(fine))]
  const [slope, colour] = [slopes.createImageData(fine, fine), colours.createImageData(fine, fine)]
  const [s, c] = [slope.data, colour.data]
  const step = (2 * fine) / N
  for (let y = 0; y < fine; y++)
    for (let x = 0; x < fine; x++) {
      const i = (y * fine + x) * 4
      const [left, right] = [height[i - Math.min(x, step) * 4]!, height[i + Math.min(fine - 1 - x, step) * 4]!]
      const [above, below] = [height[i - Math.min(y, step) * fine * 4]!, height[i + Math.min(fine - 1 - y, step) * fine * 4]!]
      const dx = (left - right) / 26 + (x / fine - 0.5) * 0.34
      const dy = (below - above) / 26 - (y / fine - 0.5) * 0.34
      const long = Math.sqrt(dx * dx + dy * dy + 1)
      s[i] = ((dx / long) * 0.5 + 0.5) * 255
      s[i + 1] = ((dy / long) * 0.5 + 0.5) * 255
      s[i + 2] = (0.5 / long + 0.5) * 255
      const up = Math.min(1, Math.max(0, (height[i]! - 70) / 110))
      c[i] = 255 * (0.93 + 0.07 * up)
      c[i + 1] = 186 + 42 * up
      c[i + 2] = 74 + 66 * up
      s[i + 3] = c[i + 3] = 255
    }
  slopes.putImageData(slope, 0, 0)
  colours.putImageData(colour, 0, 0)
  const [normalMap, map] = [new CanvasTexture(slopes.canvas), new CanvasTexture(colours.canvas)]
  map.colorSpace = SRGBColorSpace
  normalMap.anisotropy = map.anisotropy = 8
  return { normalMap, map }
}

/** What the gold reflects: warm lamps above and in front, the blue of the Earth below. */
async function surroundings(renderer: WebGLRenderer) {
  const room = new Scene()
  const lamp = (wide: number, high: number, x: number, y: number, z: number, colour: string, power: number) => {
    const panel = new Mesh(
      new PlaneGeometry(wide, high),
      new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(power), side: DoubleSide }),
    )
    panel.position.set(x, y, z)
    panel.lookAt(0, 0, 0)
    room.add(panel)
  }
  room.add(
    new Mesh(
      new SphereGeometry(30, 24, 16),
      new ShaderMaterial({
        side: BackSide,
        vertexShader:
          'varying vec3 p; void main() { p = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader:
          'varying vec3 p; void main() { vec3 c = mix(vec3(.42, .33, .22), vec3(1.05, .86, .58), smoothstep(-.1, .75, p.y)); gl_FragColor = vec4(mix(c, vec3(.16, .24, .4), smoothstep(0., -.7, p.y)), 1.); }',
      }),
    ),
  )
  lamp(12, 7, -7, 9, 11, '#fff1d6', 6.5)
  lamp(3, 13, 13, 2, 7, '#ffe2b0', 3.6)
  lamp(15, 9, 2, 5, 17, '#ffe9c4', 2.1)
  lamp(9, 3, -3, -5, 16, '#ffcf8a', 0.8)
  lamp(22, 3, 0, -10, 8, '#8fc4ff', 0.8)
  lamp(16, 8, 0, 8, -14, '#fff0d8', 3)
  // Preparing this light takes the graphics card about two seconds, and the page would stand still meanwhile. So we go
  // through it once without drawing, which lets the card prepare in the background, and then do it for real.
  const waiting: Promise<unknown>[] = []
  let rehearsing = true
  const stage = new Proxy(renderer, {
    get: (real, name) =>
      name === 'render' && rehearsing
        ? (...what: Parameters<WebGLRenderer['render']>) => void waiting.push(real.compileAsync(...what))
        : Reflect.get(real, name),
  })
  const maker = new PMREMGenerator(stage)
  maker.fromScene(room, 0.03).dispose()
  await Promise.all(waiting)
  rehearsing = false
  const { texture } = maker.fromScene(room, 0.03)
  maker.dispose()
  return texture
}

/**
 * A struck gold coin, one unit in radius, whose front looks along +z. It waits for the font of its lettering. `fine` is how many
 * points wide its faces are: on a phone, half as many look the same and are ready four times sooner.
 */
export async function makeCoin(renderer: WebGLRenderer, fine: 512 | 1024) {
  await document.fonts.load('800 100px Nunito').catch(() => [])
  const coin = new Group()
  const gold = { metalness: 1, roughness: 0.23, envMap: await surroundings(renderer), envMapIntensity: 1.15 }
  const edge = new MeshStandardMaterial({ ...gold, color: 0xffcf63, roughness: 0.22, side: DoubleSide })
  for (const back of [false, true]) {
    await breath()
    const face = new Mesh(new CircleGeometry(0.905, 96), new MeshStandardMaterial({ ...gold, ...(await maps(back, fine)) }))
    face.position.z = back ? -0.085 : 0.085
    face.rotation.y = back ? Math.PI : 0
    coin.add(face)
  }
  const half = [
    [0.9, 0.084],
    [0.915, 0.112],
    [0.935, 0.121],
    [0.965, 0.121],
    [0.985, 0.11],
    [1, 0.09],
  ] as const
  const rim = new Mesh(
    new LatheGeometry([...half.map(([r, z]) => new Vector2(r, z)), ...half.toReversed().map(([r, z]) => new Vector2(r, -z))], 160),
    edge,
  )
  const ridges = new CylinderGeometry(1.004, 1.004, 0.165, 360, 1, true)
  const p = ridges.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const sunk = Math.round((Math.atan2(p.getX(i), p.getZ(i)) / Math.PI / 2 + 1) * 360) % 3 === 0 ? 0.984 : 1
    p.setX(i, p.getX(i) * sunk)
    p.setZ(i, p.getZ(i) * sunk)
  }
  ridges.computeVertexNormals()
  for (const part of [rim, new Mesh(ridges, edge)]) {
    part.rotation.x = Math.PI / 2
    coin.add(part)
  }
  return coin
}
