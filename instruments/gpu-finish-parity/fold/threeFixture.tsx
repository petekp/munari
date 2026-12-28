import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { addAfterEffect, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { Surface, SurfaceCanvas, createSurfaceLight, deformSurfaceGeometry } from '@petepetrash/munari'
import { CAMERA_FOV, SHEET, VIEW, axis, curlPoint, finish, foldPoint, lampHeight, scale, segments, spin, tangentPose, type Shape } from './shapes'

const { width, height } = VIEW
const params = new URLSearchParams(location.search)
const matchesDom = params.has('matchDom')
const distance = height / 2 / Math.tan((CAMERA_FOV * Math.PI) / 360)
const key = createSurfaceLight({ x: 60, y: height / 2, z: lampHeight, brightness: 1 })
const lighting = { key, rim: false as const, environmentIntensity: 0.4 }
const frame = () => new Promise<number>(requestAnimationFrame)

let shown = false
let shape: Shape = 'flat'
let radians = 0
let along = 0
let draws = 0
/** Draws in a row whose sheet wore its own material, not one that stands in while a pipeline builds. */
let settledDraws = 0

const BEND_FRAMES = 30
const RECORDED_FRAMES = 120
const CURL_DEGREES = 120

/** A sheet that curls over `BEND_FRAMES` drawn frames and stays curled, or one that is curled in every frame. */
type Bend = 'bending' | 'bent'

/** One line of the canvas for each drawn frame of a bend. */
interface Recording {
  readonly bend: Bend
  readonly lines: CanvasRenderingContext2D
  readonly times: number[]
  /** Starts at the first frame that draws the card. */
  readonly fromMount: boolean
  readonly finish: () => void
}
let recording: Recording | null = null

function light(end: number) {
  key.set({ x: width / 2 + (axis === 'y' ? end * 255 : 0), y: height / 2 + (axis === 'x' ? end * 205 : 0) })
}

function bentPoint(x: number, y: number) {
  if (shape === 'fold') return foldPoint(x, y, radians)
  return shape === 'curl' ? curlPoint(x, y, radians) : { x, y, z: 0 }
}

/** The page-aligned mesh is a unit plane one unit from the camera; the other is in CSS px. */
function bendMatched(geometry: THREE.BufferGeometry) {
  deformSurfaceGeometry(geometry, [1, 1], (x, y) => {
    const at = bentPoint((x - 0.5) * SHEET.width, (0.5 - y) * SHEET.height)
    return { x: at.x / SHEET.width + 0.5, y: 0.5 - at.y / SHEET.height, z: at.z / distance }
  })
}

/**
 * The key's height is measured from the mesh's origin, so a flat sheet laid
 * against the curl moves its vertices inside its own plane and keeps its origin.
 */
function poseManual(mesh: THREE.Mesh) {
  const rigid = shape === 'negative' ? -radians : shape === 'positive' ? radians : 0
  const tangent = shape === 'tangent' ? tangentPose(along, radians) : { turn: 0, x: 0, y: 0, z: 0 }
  mesh.rotation.set(axis === 'x' ? rigid : 0, axis === 'y' ? rigid + tangent.turn : 0, shape === 'turned' ? -radians : rigid === 0 ? 0 : spin)
  const inPlane = tangent.x * Math.cos(tangent.turn) - tangent.z * Math.sin(tangent.turn)
  const outOfPlane = tangent.x * Math.sin(tangent.turn) + tangent.z * Math.cos(tangent.turn)
  deformSurfaceGeometry(mesh.geometry, [SHEET.width, SHEET.height], (x, y) => {
    const at = bentPoint(x - SHEET.width / 2, SHEET.height / 2 - y)
    return { x: at.x + SHEET.width / 2 + inPlane, y: SHEET.height / 2 - at.y, z: at.z + outOfPlane }
  })
}

let drawnMaterial: THREE.Material | null = null
let observer: THREE.Mesh['onAfterRender'] | null = null
function observeMaterial(mesh: THREE.Mesh) {
  if (mesh.onAfterRender === observer) return
  const after = mesh.onAfterRender
  observer = function (renderer, scene, camera, geometry, material, group) {
    after.call(mesh, renderer, scene, camera, geometry, material, group)
    drawnMaterial = material
  }
  mesh.onAfterRender = observer
}

let drawsSeen = 0
function afterDraw(canvas: HTMLCanvasElement, mesh: THREE.Mesh | null) {
  if (draws === drawsSeen) return
  drawsSeen = draws
  settledDraws = mesh !== null && drawnMaterial === mesh.material ? settledDraws + 1 : 0
  if (!recording) return
  const { lines, times, fromMount, finish: finishRecording } = recording
  const row = times.length
  lines.clearRect(0, row, width, 1)
  lines.drawImage(canvas, 0, height / 2, width, 1, 0, row, width, 1)
  const awaitsCard = fromMount && row === 0 && lines.getImageData(0, 0, width, 1).data.every((value) => value === 0)
  if (awaitsCard) return
  times.push(performance.now())
  // Incomplete draws are kept: a card that goes missing is what the recording looks for.
  // oxlint-disable-next-line instrument-capture/no-frame-count-capture
  if (times.length === RECORDED_FRAMES) finishRecording()
}

async function record(bend: Bend, fromMount: boolean) {
  const strip = document.createElement('canvas')
  strip.width = width
  strip.height = RECORDED_FRAMES
  const lines = strip.getContext('2d', { willReadFrequently: true })
  if (!lines) throw Error('No 2D canvas')
  const times: number[] = []
  shape = 'curl'
  await new Promise<void>((resolve) => {
    recording = { bend, lines, times, fromMount, finish: resolve }
  })
  recording = null
  return { times, pixels: lines.getImageData(0, 0, width, RECORDED_FRAMES).data }
}
type Strip = Awaited<ReturnType<typeof record>>

async function recordFromFlat(bend: Bend): Promise<Strip> {
  shape = 'flat'
  await draw()
  settledDraws = 0
  return record(bend, false)
}

const mountedAs = params.get('mountedAs')
const mountBend: Bend | null = mountedAs === 'bending' || mountedAs === 'bent' ? mountedAs : null
const FIRST_BEND_LAMP = 0.6
if (mountBend) light(FIRST_BEND_LAMP)
const mounted = mountBend ? record(mountBend, true) : null

/**
 * The first bend of a sheet, frame by frame, against the same bend once every
 * pipeline is built: how far the light is off, and how many pixels are empty.
 */
async function firstBend() {
  light(FIRST_BEND_LAMP)
  const first = await (mounted ?? recordFromFlat('bending'))
  await draw()
  const second = await recordFromFlat(mountBend ?? 'bending')
  const start = first.times[0] ?? 0
  return first.times.map((time, row) => {
    let off = 0
    let empty = 0
    for (let i = row * width * 4; i < (row + 1) * width * 4; i += 4) {
      for (let c = 0; c < 4; c++) off = Math.max(off, Math.abs((first.pixels[i + c] ?? 0) - (second.pixels[i + c] ?? 0)))
      if (first.pixels[i + 3] === 0 && second.pixels[i + 3] !== 0) empty++
    }
    return { ms: Math.round(time - start), off, empty }
  })
}

function bentShare({ bend, times }: Recording): number {
  return bend === 'bent' ? 1 : Math.min((times.length + 1) / BEND_FRAMES, 1)
}

function Sheet() {
  const mesh = useRef<THREE.Mesh>(null)
  const canvas = useThree((state) => state.gl.domElement)
  useFrame(() => {
    draws++
    if (!mesh.current) return
    observeMaterial(mesh.current)
    if (recording) radians = (bentShare(recording) * CURL_DEGREES * Math.PI) / 180
    if (matchesDom) bendMatched(mesh.current.geometry)
    else poseManual(mesh.current)
  })
  useEffect(() => addAfterEffect(() => afterDraw(canvas, mesh.current)), [canvas])
  return matchesDom
    ? <Surface.Mesh ref={mesh} placement="match-dom" geometry={<planeGeometry args={[1, 1, ...segments]} />} />
    : <Surface.Mesh ref={mesh} placement="manual" geometry={<planeGeometry args={[SHEET.width, SHEET.height, ...segments]} />} />
}

async function draw() {
  const until = draws + 3
  const start = performance.now()
  while (draws < until || settledDraws < 3) {
    if (performance.now() - start > 10000) throw Error('No settled renderer frame')
    await frame()
  }
}

window.foldCheck = {
  light,
  ready: () => shown,
  async display(next: Shape, angle: number, lamp: number, at = 0) {
    shape = next
    along = at
    radians = (angle * Math.PI) / 180
    light(lamp)
    await draw()
  },
  settle: draw,
  firstBend,
}

const root = document.getElementById('root')
if (!root) throw Error('Missing fixture root')
createRoot(root).render(
  <>
    <div style={{ position: 'absolute', ...SHEET }}>
      <Surface.Root canvasId="fold" inScene finish={finish} onPresentationChange={(value) => { shown = value === 'scene' }}>
        <Surface.HTML size={[SHEET.width, SHEET.height]}>
          <div className="sheet">
            <span style={{ position: 'absolute', left: 12, top: 8, font: '12px monospace' }}>Dispatch 04</span>
          </div>
        </Surface.HTML>
        <Surface.Scene>
          <Sheet />
        </Surface.Scene>
      </Surface.Root>
    </div>
    <SurfaceCanvas
      id="fold"
      pointerMode="surfaces"
      frameloop="always"
      dpr={scale}
      camera={{ fov: CAMERA_FOV, position: [0, 0, distance], near: 0.1, far: 4000 }}
      gl={{ alpha: true, antialias: false }}
      lighting={lighting}
      onCreated={({ gl }) => gl.setClearAlpha(0)}
      style={{ position: 'absolute', left: 0, top: 0, width, height }}
    />
  </>,
)

declare global {
  interface Window {
    foldCheck: unknown
  }
}
