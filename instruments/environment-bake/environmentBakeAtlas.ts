// Environment bake, atlas mode — bakeEnvironment on a renderer of its own,
// held against three's PMREMGenerator on the same renderer. variant=webgl
// forces three's WebGL 2 fallback.
//
// Each case renders five metal spheres, roughness 0 to 1, once under three's
// atlas and once under the bake, into a 320 × 64 canvas, and keeps both
// images for run.mjs to compare in ΔE2000:
// - scene-<face>: a scene source whose only object is a sphere around the
//   bake's position, coloured by its direction from a cube texture, at
//   face sizes 16, 64 and 256, against three's fromCubemap of that texture.
//   three's fromScene is no reference: it draws each face a texel short of
//   what its reader expects, and applies near and far only at its shared
//   camera's first render (environmentBaker.ts).
// - scene-clip: the same at face 256 with Chrome hand's near 1 and far 200,
//   and a box 0.5 from the bake inside the near plane, which must not show.
// - equirect, equirect-uv, cube, rt-cube: a texture whose colour follows
//   its direction, against fromEquirectangular or fromCubemap. three sizes
//   a texture's atlas from the texture, so each is made at face size 64.
//   equirect-uv is the equirect left with UVMapping. Knobs bakes its art
//   the same way: a 256 × 128 canvas at face size 64.
// - room-0.04, room-0.01, map-1024: each remaining scene's call to three
//   before its move to bakeEnvironment, against the bake it makes now.
//   Light blurred three's RoomEnvironment by 0.04; the
//   finish rig blurred its studio by 0.01, here the same room; Workspace
//   and the cutaway baked a 1024 × 512 half-float equirect. The room cases
//   draw three's faces as the bake does (withReaderFaces), so they judge
//   the blur of the scene alone; the scene cases judge the faces. room-0.04-three and
//   room-0.01-three are the calls exactly as the scenes made them, logged
//   without a bar: three's 90° faces differ from the reader's at the edges.
// Each of three's atlases gets the bake's own blur per level (withLobeLevels),
// so these cases say nothing about it. environmentBakeLobes.ts records that.
// It also records each face size's atlas dimensions next to three's, the
// clear-colour box renders of a texture bake and of a scene bake, the
// renderer state around a bake and a bake that throws, and an abort while
// the prebuild builds.
//
// Ownership: this module records; run.mjs judges.

import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { CubeRenderTarget, MeshBasicNodeMaterial, MeshStandardNodeMaterial, PMREMGenerator, WebGPURenderer } from 'three/webgpu'
import { cubeTexture, float, positionWorld, vec3 } from 'three/tsl'
import { bakeEnvironment, type EnvironmentFaceSize, type EnvironmentSource } from '@petepetrash/munari/advanced'
import { withReaderFaces } from '../../packages/react/src/primitives/environment/environmentBaker.ts'
import { withLobeLevels } from '../../packages/react/src/primitives/environment/environmentLevels.ts'
import { backendOf, fail, type EnvironmentBakeRecord } from './environmentBakeHarness'
import { recordLobes } from './environmentBakeLobes'

const WIDTH = 320
const HEIGHT = 64
const ROUGHNESS = [0, 0.25, 0.5, 0.75, 1]
const FACE_SIZES: readonly EnvironmentFaceSize[] = [16, 32, 64, 128, 256]
const TEXTURE_FACE = 64

interface SphereRow {
  readonly scene: THREE.Scene
  readonly camera: THREE.OrthographicCamera
}

function sphereRow(): SphereRow {
  const scene = new THREE.Scene()
  ROUGHNESS.forEach((roughness, index) => {
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.45, 64, 32), new MeshStandardNodeMaterial({ color: '#ffffff', metalness: 1, roughness }))
    sphere.position.x = index - 2
    scene.add(sphere)
  })
  const camera = new THREE.OrthographicCamera(-2.5, 2.5, 0.5, -0.5, 0.1, 10)
  camera.position.z = 5
  return { scene, camera }
}

function room(nonce: number): THREE.Scene {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#203040')
  const boxes: [number, number, number, string][] = [[5, 0, 0, '#ff4020'], [-5, 0, 0, '#20ff40'], [0, 5, 0, '#4020ff'], [0, -5, 0, '#ffe020'], [0, 0, 5, '#ff20e0'], [0, 0, -5, '#20e0ff'], [3, 3, 3, '#ffffff']]
  for (const [x, y, z, color] of boxes) {
    const material = new MeshStandardNodeMaterial({ color })
    material.emissiveNode = vec3(float(nonce / 1e9))
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material)
    box.position.set(x, y, z)
    scene.add(box)
  }
  scene.add(new THREE.AmbientLight('#ffffff', 2))
  return scene
}

// ── direction-coloured textures ──────────────────────────────────────

function directionColor(x: number, y: number, z: number): string {
  const length = Math.hypot(x, y, z) || 1
  const channel = (value: number) => Math.round(((value / length + 1) / 2) * 255)
  return `rgb(${channel(x)}, ${channel(y)}, ${channel(z)})`
}

function directionEquirect(mapping: THREE.Mapping): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 4 * TEXTURE_FACE
  canvas.height = 2 * TEXTURE_FACE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('2d context unavailable')
  for (let py = 0; py < canvas.height; py++) {
    for (let px = 0; px < canvas.width; px++) {
      const longitude = ((px + 0.5) / canvas.width) * Math.PI * 2 - Math.PI
      const latitude = Math.PI / 2 - ((py + 0.5) / canvas.height) * Math.PI
      context.fillStyle = directionColor(Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude), Math.cos(latitude) * Math.cos(longitude))
      context.fillRect(px, py, 1, 1)
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.mapping = mapping
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

// The cube map face order and orientation (+x, -x, +y, -y, +z, -z), with
// (u, v) running right and down across each face.
const FACE_DIRECTIONS: ((u: number, v: number) => [number, number, number])[] = [
  (u, v) => [1, -v, -u],
  (u, v) => [-1, -v, u],
  (u, v) => [u, 1, v],
  (u, v) => [u, -1, -v],
  (u, v) => [u, -v, 1],
  (u, v) => [-u, -v, -1],
]

function directionCube(size: number): THREE.CubeTexture {
  const faces = FACE_DIRECTIONS.map((direction) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const context = canvas.getContext('2d')
    if (!context) throw new Error('2d context unavailable')
    const image = context.createImageData(size, size)
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const [x, y, z] = direction(((px + 0.5) / size) * 2 - 1, ((py + 0.5) / size) * 2 - 1)
        const length = Math.hypot(x, y, z)
        const offset = (py * size + px) * 4
        image.data[offset] = Math.round(((x / length + 1) / 2) * 255)
        image.data[offset + 1] = Math.round(((y / length + 1) / 2) * 255)
        image.data[offset + 2] = Math.round(((z / length + 1) / 2) * 255)
        image.data[offset + 3] = 255
      }
    }
    context.putImageData(image, 0, 0)
    return canvas
  })
  const cube = new THREE.CubeTexture(faces)
  cube.colorSpace = THREE.SRGBColorSpace
  cube.needsUpdate = true
  return cube
}

/** A sphere of radius 50 around the origin that shows `cube` in the direction of each point, and optionally a red box at `occluder`. */
function directionScene(cube: THREE.CubeTexture, occluder?: THREE.Vector3): THREE.Scene {
  const scene = new THREE.Scene()
  const material = new MeshBasicNodeMaterial({ side: THREE.BackSide })
  material.colorNode = cubeTexture(cube, positionWorld.normalize())
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 64, 32), material))
  if (occluder) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.6, 0.6), new MeshBasicNodeMaterial({ color: '#ff0000' }))
    box.position.copy(occluder)
    scene.add(box)
  }
  return scene
}

// ── readback ─────────────────────────────────────────────────────────

const readback = document.createElement('canvas')
readback.width = WIDTH
readback.height = HEIGHT
const readbackContext = readback.getContext('2d', { willReadFrequently: true })

function encode(bytes: Uint8ClampedArray): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** Draws the sphere row under `environment` and returns the canvas's RGBA bytes, base64, read in the same task. */
function renderUnder(renderer: WebGPURenderer, row: SphereRow, environment: THREE.Texture): string {
  if (!readbackContext) throw new Error('readback context unavailable')
  row.scene.environment = environment
  renderer.setRenderTarget(null)
  renderer.render(row.scene, row.camera)
  readbackContext.clearRect(0, 0, WIDTH, HEIGHT)
  readbackContext.drawImage(renderer.domElement, 0, 0, WIDTH, HEIGHT)
  return encode(readbackContext.getImageData(0, 0, WIDTH, HEIGHT).data)
}

// ── cases ────────────────────────────────────────────────────────────

interface Context {
  readonly record: EnvironmentBakeRecord
  readonly renderer: WebGPURenderer
  readonly pmrem: PMREMGenerator
  readonly row: SphereRow
}

// A generator of its own for each reference: three's keeps the shader of
// the first cube texture it bakes (PMREMGenerator.js _textureToCubeUV), and
// on WebGL 2 that draws a later cube render target mirrored.
async function compare(context: Context, name: string, source: EnvironmentSource, faceSize: EnvironmentFaceSize, reference: (pmrem: PMREMGenerator) => THREE.RenderTarget, blurRadians = 0, gated = true) {
  const { record, renderer, row } = context
  const generator = new PMREMGenerator(renderer)
  const expected = withLobeLevels(renderer, faceSize, () => reference(generator))
  generator.dispose()
  const baked = await bakeEnvironment(renderer, source, { faceSize, blurRadians })
  record.images[`${name}:three`] = renderUnder(renderer, row, expected.texture)
  record.images[`${name}:bake`] = renderUnder(renderer, row, baked.texture)
  record.events.push({ k: 'compare', name, gated, threeWidth: expected.width, threeHeight: expected.height, bakeWidth: baked.texture.width, bakeHeight: baked.texture.height })
  row.scene.environment = null
  expected.dispose()
  baked.dispose()
}

async function dimensions({ record, renderer, pmrem }: Context) {
  const empty = new THREE.Scene()
  for (const faceSize of FACE_SIZES) {
    const expected = pmrem.fromScene(empty, 0, 0.1, 100, { size: faceSize })
    const baked = await bakeEnvironment(renderer, { kind: 'scene', scene: empty }, { faceSize })
    record.events.push({ k: 'dimensions', faceSize, threeWidth: expected.width, threeHeight: expected.height, bakeWidth: baked.texture.width, bakeHeight: baked.texture.height })
    expected.dispose()
    baked.dispose()
  }
}

async function textures(context: Context) {
  const { renderer } = context
  const equirect = directionEquirect(THREE.EquirectangularReflectionMapping)
  const equirectUV = directionEquirect(THREE.UVMapping)
  const cube = directionCube(TEXTURE_FACE)
  const rtCube = new CubeRenderTarget(TEXTURE_FACE).fromEquirectangularTexture(renderer, equirect)
  await compare(context, 'equirect', { kind: 'equirect', texture: equirect }, TEXTURE_FACE, (pmrem) => pmrem.fromEquirectangular(equirect))
  await compare(context, 'equirect-uv', { kind: 'equirect', texture: equirectUV }, TEXTURE_FACE, (pmrem) => pmrem.fromEquirectangular(equirect))
  await compare(context, 'cube', { kind: 'cube', texture: cube }, TEXTURE_FACE, (pmrem) => pmrem.fromCubemap(cube))
  await compare(context, 'rt-cube', { kind: 'cube', texture: rtCube.texture }, TEXTURE_FACE, (pmrem) => pmrem.fromCubemap(rtCube.texture))
  rtCube.dispose()
}

function halfFloatEquirect(): THREE.DataTexture {
  const width = 1024
  const height = 512
  const data = new Uint16Array(width * height * 4)
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const longitude = ((px + 0.5) / width) * Math.PI * 2 - Math.PI
      const latitude = Math.PI / 2 - ((py + 0.5) / height) * Math.PI
      const direction = [Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude), Math.cos(latitude) * Math.cos(longitude)]
      const offset = (py * width + px) * 4
      direction.forEach((value, channel) => {
        data[offset + channel] = THREE.DataUtils.toHalfFloat(value + 1)
      })
      data[offset + 3] = THREE.DataUtils.toHalfFloat(1)
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.needsUpdate = true
  return texture
}

async function consumers(context: Context) {
  const { renderer } = context
  const studio = new RoomEnvironment()
  for (const blurRadians of [0.04, 0.01]) {
    await compare(context, `room-${blurRadians}`, { kind: 'scene', scene: studio }, 256, (pmrem) => {
      let atlas: THREE.RenderTarget | null = null
      withReaderFaces(renderer, studio, 256, 0.1, 100, () => {
        atlas = pmrem.fromScene(studio, blurRadians)
      })
      if (!atlas) throw new Error('three made no atlas')
      return atlas
    }, blurRadians)
    // The call Light made before, unchanged: reported, since the bake corrects its face edges.
    await compare(context, `room-${blurRadians}-three`, { kind: 'scene', scene: studio }, 256, (pmrem) => pmrem.fromScene(studio, blurRadians), blurRadians, false)
  }
  studio.dispose()
  const map = halfFloatEquirect()
  await compare(context, 'map-1024', { kind: 'equirect', texture: map }, 256, (pmrem) => pmrem.fromEquirectangular(map))
  map.dispose()
}

async function scenes(context: Context) {
  for (const faceSize of [16, 64, 256] as const) {
    const cube = directionCube(faceSize)
    const scene = directionScene(cube)
    await compare(context, `scene-${faceSize}`, { kind: 'scene', scene, near: 0.1, far: 100 }, faceSize, (pmrem) => pmrem.fromCubemap(cube))
    cube.dispose()
  }
  const cube = directionCube(256)
  const clipped = directionScene(cube, new THREE.Vector3(0.5, 0, 0))
  await compare(context, 'scene-clip', { kind: 'scene', scene: clipped, near: 1, far: 200 }, 256, (pmrem) => pmrem.fromCubemap(cube))
  cube.dispose()
}

/** Counts three's clear-colour box renders (PMREMGenerator.js _sceneToCubeUV) during `run`. */
async function boxRenders(renderer: WebGPURenderer, run: () => Promise<void>): Promise<number> {
  let boxes = 0
  const render = renderer.render
  renderer.render = function (object, camera) {
    if (object instanceof THREE.Mesh && !Array.isArray(object.material) && object.material.name === 'PMREM.Background') boxes++
    return render.call(this, object, camera)
  }
  try {
    await run()
  } finally {
    renderer.render = render
  }
  return boxes
}

async function clearBox({ record, renderer }: Context) {
  const texture = await boxRenders(renderer, () => bakeEnvironment(renderer, { kind: 'equirect', texture: directionEquirect(THREE.EquirectangularReflectionMapping) }, { faceSize: 32 }).then((baked) => baked.dispose()))
  const scene = await boxRenders(renderer, () => bakeEnvironment(renderer, { kind: 'scene', scene: room(1) }, { faceSize: 32 }).then((baked) => baked.dispose()))
  record.events.push({ k: 'clear-box', texture, scene })
}

function rendererState(renderer: WebGPURenderer, scene: THREE.Scene): string {
  const clear = renderer.getClearColor(new THREE.Color())
  return JSON.stringify({
    target: renderer.getRenderTarget()?.texture.uuid ?? null,
    cubeFace: renderer.getActiveCubeFace(),
    mipmapLevel: renderer.getActiveMipmapLevel(),
    autoClear: renderer.autoClear,
    clear: clear.getHexString(),
    clearAlpha: renderer.getClearAlpha(),
    toneMapping: renderer.toneMapping,
    outputColorSpace: renderer.outputColorSpace,
    background: scene.background instanceof THREE.Color ? scene.background.getHexString() : String(scene.background),
  })
}

// The throwing mesh throws only inside a render, so the bake's draw throws
// after three's generator has changed the renderer. compileAsync also runs
// onBeforeRender (Renderer.js renderObject), so the prebuild would throw
// first, before anything changed.
async function state({ record, renderer }: Context) {
  const target = new THREE.RenderTarget(8, 8)
  const scene = room(2)
  const render = renderer.render
  let rendering = false
  renderer.render = function (object, camera) {
    rendering = true
    try {
      return render.call(this, object, camera)
    } finally {
      rendering = false
    }
  }
  try {
    for (const throwing of [false, true]) {
      renderer.setRenderTarget(target)
      renderer.autoClear = true
      renderer.setClearColor('#123456', 0.5)
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      const thrower = new THREE.Mesh(new THREE.BoxGeometry(), new MeshStandardNodeMaterial())
      thrower.onBeforeRender = () => {
        if (rendering) throw new Error('a bake that throws, on purpose')
      }
      if (throwing) scene.add(thrower)
      const before = rendererState(renderer, scene)
      let threw = 'none'
      await bakeEnvironment(renderer, { kind: 'scene', scene }, { faceSize: 32 }).then((baked) => baked.dispose(), (error: Error) => {
        threw = error.message
      })
      record.events.push({ k: 'state', throwing, threw, before, after: rendererState(renderer, scene) })
      scene.remove(thrower)
    }
  } finally {
    renderer.render = render
  }
  renderer.toneMapping = THREE.NoToneMapping
  renderer.setRenderTarget(null)
  renderer.autoClear = true
  renderer.setClearColor('#000000', 1)
  target.dispose()
}

async function abort({ record, renderer }: Context) {
  const controller = new AbortController()
  const reason = new Error('aborted on purpose')
  let threwAtCall = false
  let pending: Promise<unknown> = Promise.resolve()
  try {
    pending = bakeEnvironment(renderer, { kind: 'scene', scene: room(Math.floor(Math.random() * 1e6) + 10) }, { faceSize: 64, signal: controller.signal })
  } catch {
    threwAtCall = true
  }
  const started = performance.now()
  while (window.__envPipelinesBuilding === 0 && performance.now() - started < 2000) await new Promise((resolve) => setTimeout(resolve, 0))
  const buildingAtAbort = window.__envPipelinesBuilding
  controller.abort(reason)
  const outcome = await pending.then(() => 'resolved', (error: Error) => (error === reason ? 'rejected with the reason' : `rejected with ${error.message}`))
  record.events.push({ k: 'abort', threwAtCall, buildingAtAbort, buildingAtSettle: window.__envPipelinesBuilding, outcome })
}

export async function runAtlasMode(record: EnvironmentBakeRecord, variant: string): Promise<void> {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const renderer = new WebGPURenderer({ canvas, antialias: false, alpha: false, forceWebGL: variant === 'webgl' })
  renderer.setPixelRatio(1)
  renderer.setSize(WIDTH, HEIGHT, false)
  try {
    await renderer.init()
    record.backend = backendOf(renderer)
    const context: Context = { record, renderer, pmrem: new PMREMGenerator(renderer), row: sphereRow() }
    await dimensions(context)
    await scenes(context)
    await textures(context)
    await consumers(context)
    await recordLobes(record, renderer)
    await clearBox(context)
    await state(context)
    if (record.backend === 'webgpu') await abort(context)
  } catch (cause) {
    fail(record, cause)
  }
  record.done = true
}
