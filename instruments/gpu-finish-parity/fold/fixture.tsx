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
import { paperColdPress, polymerCharcoal, aluminumBlue } from '../../../registry/finishes/finishes'

const params = new URLSearchParams(location.search)
const axis = params.get('axis') === 'x' ? 'x' : 'y'
const preset = params.get('preset')
const brushed = { ...aluminumBlue, anisotropy: { amount: 0.9, rotation: Math.PI / 5 } }
const surface = preset === 'paper' ? paperColdPress : preset === 'metal' ? brushed : polymerCharcoal
const finish = { ...surface, side: params.has('frontOnly') ? ('front' as const) : ('double' as const) }
const spin = preset === 'metal' ? Math.PI / 5 : 0
const width = 640,
  height = 480
const id = 'fold'
const key = createSurfaceLight({ x: 60, y: height / 2, z: 240, brightness: 1 })
const rig = { key, rim: false as const, environmentIntensity: 0.4 }
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const frame = () => new Promise<number>(requestAnimationFrame)
let renderer: GpuRenderer | null = null
let acceptedAt: number | null = null
let shown = false
let shape = params.has('startFolded') ? 'fold' : 'flat',
  poseVersion = 0,
  applied = -1
let radians = (Number(params.get('angle') ?? 0) * Math.PI) / 180
const softboxSize = params.has('softbox') ? ([260, 90] as const) : undefined
function light(end: number) {
  key.set({
    x: width / 2 + (axis === 'y' ? end * 255 * Math.cos(spin) : 0),
    y: height / 2 + (axis === 'x' ? end * 205 : -end * 255 * Math.sin(spin)),
    size: softboxSize,
  })
}
let verticesFolded = false
function pose(ctx: SurfaceFrameContext) {
  const folded = shape === 'fold'
  const angle = shape === 'negative' ? -radians : shape === 'positive' ? radians : 0
  ctx.setPose({
    ...ctx.basePose,
    sx: params.has('mirror') ? -1 : 1,
    rx: axis === 'x' ? angle : 0,
    ry: axis === 'y' ? angle : 0,
    rz: shape === 'negative' || shape === 'positive' ? spin : 0,
  })
  if (applied === poseVersion) return
  applied = poseVersion
  if (!folded && !verticesFolded) return
  verticesFolded = folded
  const cosine = folded ? Math.cos(radians) : 1
  const sine = folded ? Math.sin(radians) : 0
  const twist = folded ? spin : 0,
    c = Math.cos(twist),
    s = Math.sin(twist)
  const place = (x: number, y: number) => {
    const u = axis === 'y' ? x * cosine : x,
      v = axis === 'x' ? y * cosine : y
    return { x: u * c - v * s, y: u * s + v * c, z: axis === 'x' ? Math.abs(y) * sine : -Math.abs(x) * sine }
  }
  if (preset !== 'metal') {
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
async function display(next: string, angle: number, lamp: number) {
  shape = next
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
      <div style={{ position: 'absolute', width: 300, height: 220, left: 170, top: 130 }}>
        <Surface
          finish={finish}
          inScene
          segments={[2, 2]}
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
