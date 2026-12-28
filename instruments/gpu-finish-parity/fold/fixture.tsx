import { createRoot } from 'react-dom/client'
import {
  Surface,
  SurfaceCanvas,
  captureEngine,
  createSurfaceLight,
  getGpuHostStats,
  requestGpuFrame,
  type GpuRenderer,
  type SurfaceFrameContext,
} from '@petepetrash/munari/gpu'
import { SHEET, VIEW, axis, curlPoint, finish, foldPoint, isMetal, lampHeight, segments, spin, tangentPose, type Shape } from './shapes'

const params = new URLSearchParams(location.search)
const { width, height } = VIEW
const id = 'fold'
const key = createSurfaceLight({ x: 60, y: height / 2, z: lampHeight, brightness: 1 })
const rig = { key, rim: false as const, environmentIntensity: 0.4 }
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const frame = () => new Promise<number>(requestAnimationFrame)
let renderer: GpuRenderer | null = null
let acceptedAt: number | null = null
let shown = false
let shape: Shape = params.has('startFolded') ? 'fold' : 'flat',
  poseVersion = 0,
  applied = -1,
  along = 0
let radians = (Number(params.get('angle') ?? 0) * Math.PI) / 180
const softboxSize = params.has('softbox') ? ([260, 90] as const) : undefined
function light(end: number) {
  key.set({
    x: width / 2 + (axis === 'y' ? end * 255 * Math.cos(spin) : 0),
    y: height / 2 + (axis === 'x' ? end * 205 : -end * 255 * Math.sin(spin)),
    size: softboxSize,
  })
}
let verticesMoved = false
function pose(ctx: SurfaceFrameContext) {
  const moves = shape === 'fold' || shape === 'curl'
  const angle = shape === 'negative' ? -radians : shape === 'positive' ? radians : 0
  ctx.setPose({
    ...ctx.basePose,
    sx: params.has('mirror') ? -1 : 1,
    rx: axis === 'x' ? angle : 0,
    ry: axis === 'y' ? angle : 0,
    rz: shape === 'negative' || shape === 'positive' ? spin : 0,
  })
  if (shape === 'tangent') {
    const at = tangentPose(along, radians)
    ctx.setPose({ ...ctx.basePose, x: ctx.basePose.x + at.x, z: ctx.basePose.z + at.z, ry: at.turn })
  }
  if (shape === 'turned') ctx.setPose({ ...ctx.basePose, rz: -radians })
  if (applied === poseVersion) return
  applied = poseVersion
  if (!moves && !verticesMoved) return
  verticesMoved = moves
  const place = (x: number, y: number) => {
    if (shape === 'fold') return foldPoint(x, y, radians)
    return shape === 'curl' ? curlPoint(x, y, radians) : { x, y, z: 0 }
  }
  if (!isMetal) {
    const [w, h] = ctx.size
    ctx.deform((x, y) => {
      const p = place(x - w / 2, h / 2 - y)
      return { x: p.x + w / 2, y: h / 2 - p.y, z: p.z }
    })
    return
  }
  const geo = ctx.geometry
  for (let i = 0; i < geo.vertexCount; i++) {
    const u = geo.uvs[i * 2] ?? 0,
      v = geo.uvs[i * 2 + 1] ?? 0
    const p = place((u - 0.5) * ctx.size[0], (v - 0.5) * ctx.size[1])
    geo.positions.set([p.x, p.y, p.z], i * 3)
  }
  geo.updatePositions()
}
async function draw() {
  const before = getGpuHostStats(id).renderCount
  requestGpuFrame(id)
  const start = performance.now()
  while (getGpuHostStats(id).renderCount <= before) {
    if (performance.now() - start > 3000) throw Error('No renderer frame')
    await frame()
  }
  await renderer?.device.queue.onSubmittedWorkDone()
}
async function display(next: Shape, angle: number, lamp: number, at = 0) {
  shape = next
  along = at
  radians = (angle * Math.PI) / 180
  poseVersion++
  light(lamp)
  await draw()
}
function Fixture() {
  return (
    <SurfaceCanvas
      id={id}
      style={{ width, height }}
      lighting={rig}
      onReady={(r) => {
        renderer = r
      }}
    >
      <div style={{ position: 'absolute', ...SHEET }}>
        <Surface
          finish={finish}
          inScene
          segments={segments}
          onFrame={pose}
          onPresentationChange={(value) => {
            shown = value === 'scene'
            if (shown) acceptedAt ??= performance.now()
          }}
        >
          <div className="sheet">
            <span style={{ position: 'absolute', left: 12, top: 8, font: '12px monospace' }}>Dispatch 04</span>
          </div>
        </Surface>
      </div>
    </SurfaceCanvas>
  )
}
export const sheet = {
  id,
  display,
  light,
  renderer: () => renderer,
  first: () => acceptedAt,
  ready: () => shown && renderer && !renderer.isFallbackAdapter && captureEngine().native,
  async settle() {
    for (let i = 0; i < 30; i++) {
      const before = getGpuHostStats(id).renderCount
      await pause(80)
      if (shown && getGpuHostStats(id).renderCount === before) return
    }
    throw Error('Finish did not settle')
  },
}
const root = document.getElementById('root')
if (!root) throw Error('Missing fixture root')
createRoot(root).render(<Fixture />)
