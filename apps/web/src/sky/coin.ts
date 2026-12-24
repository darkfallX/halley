import {
  BackSide, CanvasTexture, CircleGeometry, Color, CylinderGeometry, DoubleSide, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator,
  PlaneGeometry, SRGBColorSpace, Scene, ShaderMaterial, SphereGeometry, Vector2, type WebGLRenderer,
} from 'three'

const N = 1024
const MIDDLE = N / 2
const canvas = () => {
  const c = document.createElement('canvas')
  c.width = c.height = N
  return c
}
const pen = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!

/** A face drawn as height: white stands up from the metal, black is sunk into it. */
function relief(back: boolean) {
  const drawn = canvas()
  const p = pen(drawn)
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
  const soft = pen(canvas())
  soft.filter = 'blur(3.4px)'
  soft.drawImage(drawn, 0, 0)
  return soft.getImageData(0, 0, N, N).data
}

/** Turns height into slopes for the light to catch, and makes low places a little darker, as on a coin that was handled. */
function maps(back: boolean) {
  const height = relief(back)
  const at = (x: number, y: number) => height[(clampPixel(y) * N + clampPixel(x)) * 4]!
  const [slopes, colours] = [pen(canvas()), pen(canvas())]
  const [slope, colour] = [slopes.createImageData(N, N), colours.createImageData(N, N)]
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4
      const dx = (at(x - 2, y) - at(x + 2, y)) / 26 + ((x - MIDDLE) / N) * 0.34
      const dy = (at(x, y + 2) - at(x, y - 2)) / 26 - ((y - MIDDLE) / N) * 0.34
      const long = Math.hypot(dx, dy, 1)
      slope.data.set([((dx / long) * 0.5 + 0.5) * 255, ((dy / long) * 0.5 + 0.5) * 255, (0.5 / long + 0.5) * 255, 255], i)
      const up = Math.min(1, Math.max(0, (height[i]! - 70) / 110))
      colour.data.set([255 * (0.93 + 0.07 * up), 186 + 42 * up, 74 + 66 * up, 255], i)
    }
  slopes.putImageData(slope, 0, 0)
  colours.putImageData(colour, 0, 0)
  const [normalMap, map] = [new CanvasTexture(slopes.canvas), new CanvasTexture(colours.canvas)]
  map.colorSpace = SRGBColorSpace
  normalMap.anisotropy = map.anisotropy = 8
  return { normalMap, map }
}
const clampPixel = (n: number) => (n < 0 ? 0 : n > N - 1 ? N - 1 : n)

/** What the gold reflects: warm lamps above and in front, the blue of the Earth below. */
function surroundings(renderer: WebGLRenderer) {
  const room = new Scene()
  const lamp = (wide: number, high: number, x: number, y: number, z: number, colour: string, power: number) => {
    const panel = new Mesh(new PlaneGeometry(wide, high), new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(power), side: DoubleSide }))
    panel.position.set(x, y, z)
    panel.lookAt(0, 0, 0)
    room.add(panel)
  }
  room.add(new Mesh(new SphereGeometry(30, 24, 16), new ShaderMaterial({
    side: BackSide,
    vertexShader: 'varying vec3 p; void main() { p = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying vec3 p; void main() { vec3 c = mix(vec3(.42, .33, .22), vec3(1.05, .86, .58), smoothstep(-.1, .75, p.y)); gl_FragColor = vec4(mix(c, vec3(.16, .24, .4), smoothstep(0., -.7, p.y)), 1.); }',
  })))
  lamp(12, 7, -7, 9, 11, '#fff1d6', 6.5)
  lamp(3, 13, 13, 2, 7, '#ffe2b0', 3.6)
  lamp(15, 9, 2, 5, 17, '#ffe9c4', 2.1)
  lamp(9, 3, -3, -5, 16, '#ffcf8a', 0.8)
  lamp(22, 3, 0, -10, 8, '#8fc4ff', 0.8)
  lamp(16, 8, 0, 8, -14, '#fff0d8', 3)
  const maker = new PMREMGenerator(renderer)
  const { texture } = maker.fromScene(room, 0.03)
  maker.dispose()
  return texture
}

/** A struck gold coin, one unit in radius, whose front looks along +z. The lettering is redrawn once its font has arrived. */
export function makeCoin(renderer: WebGLRenderer) {
  const coin = new Group()
  const gold = { metalness: 1, roughness: 0.23, envMap: surroundings(renderer), envMapIntensity: 1.15 }
  const edge = new MeshStandardMaterial({ ...gold, color: 0xffcf63, roughness: 0.22, side: DoubleSide })
  const faces = [false, true].map(back => {
    const face = new Mesh(new CircleGeometry(0.905, 96), new MeshStandardMaterial({ ...gold, ...maps(back) }))
    face.position.z = back ? -0.085 : 0.085
    face.rotation.y = back ? Math.PI : 0
    coin.add(face)
    return face
  })
  const half = [[0.9, 0.084], [0.915, 0.112], [0.935, 0.121], [0.965, 0.121], [0.985, 0.11], [1, 0.09]] as const
  const rim = new Mesh(new LatheGeometry([...half.map(([r, z]) => new Vector2(r, z)), ...half.toReversed().map(([r, z]) => new Vector2(r, -z))], 160), edge)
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
  void document.fonts.load('800 100px Nunito').then(() => {
    for (const [i, face] of faces.entries()) {
      face.material.map?.dispose()
      face.material.normalMap?.dispose()
      Object.assign(face.material, maps(i === 1))
      face.material.needsUpdate = true
    }
  })
  return coin
}
