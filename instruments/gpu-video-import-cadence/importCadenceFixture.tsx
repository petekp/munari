// Video import cadence fixture — one SurfaceCanvas drawing N playing videos
// through `kind: 'external-texture'` slots every frame, with the device and
// renderer wrapped to count imports, group-1 bind groups and render() CPU time.
import { createRoot } from 'react-dom/client'
import { useEffect, useMemo } from 'react'
import {
  Surface,
  SurfaceCanvas,
  createDynamicManifestDriver,
  unlitSurfaceManifest,
  type GpuRenderer,
  type MaterialManifest,
} from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

const params = new URLSearchParams(window.location.search)
const filmUrl = params.get('film') ?? ''
const cardCount = Number(params.get('n') ?? '6')
const CARD_W = 240
const CARD_H = 135
const GAP = 16

const externalVideoManifest: MaterialManifest = {
  ...unlitSurfaceManifest,
  name: 'import-cadence-video',
  wgsl: `
struct Frame {
  mvp: mat4x4f,
  modelWorld: mat4x4f,
  size: vec2f,
  viewport: vec2f,
  radii: vec4f,
};
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(1) var mediaSampler: sampler;
@group(1) @binding(2) var videoTex: texture_external;
@vertex
fn vsMain(@location(0) position: vec3f, @location(1) uv: vec2f) -> VertexOutput {
  return VertexOutput(frame.mvp * vec4f(position, 1.0), uv);
}
@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let c = textureSampleBaseClampToEdge(videoTex, mediaSampler, vec2f(input.uv.x, 1.0 - input.uv.y));
  return vec4f(c.rgb * c.a, c.a);
}
`,
}

interface CadenceCounts {
  renders: number
  renderCpuMs: number[]
  gpuPassMs: number[]
  repeatImportMs: number[]
  newImportMs: number[]
  importCalls: number
  newExternalTextures: number
  externalBindGroups: number
  videoFramesPresented: number
  animationFrames: number
}

const counts: CadenceCounts = {
  renders: 0,
  renderCpuMs: [],
  gpuPassMs: [],
  repeatImportMs: [],
  newImportMs: [],
  importCalls: 0,
  newExternalTextures: 0,
  externalBindGroups: 0,
  videoFramesPresented: 0,
  animationFrames: 0,
}
const seenExternal = new WeakSet<GPUExternalTexture>()
const videos: HTMLVideoElement[] = []
let renderer: GpuRenderer | null = null

function instrument(r: GpuRenderer) {
  const { device } = r
  const importExternalTexture = device.importExternalTexture.bind(device)
  device.importExternalTexture = (desc) => {
    counts.importCalls += 1
    const t0 = performance.now()
    const ext = importExternalTexture(desc)
    const ms = performance.now() - t0
    if (seenExternal.has(ext)) {
      counts.repeatImportMs.push(ms)
    } else {
      seenExternal.add(ext)
      counts.newExternalTextures += 1
      counts.newImportMs.push(ms)
    }
    return ext
  }
  const createBindGroup = device.createBindGroup.bind(device)
  device.createBindGroup = (desc) => {
    for (const entry of desc.entries) {
      if (entry.resource instanceof GPUExternalTexture) {
        counts.externalBindGroups += 1
        break
      }
    }
    return createBindGroup(desc)
  }
  const render = r.render.bind(r)
  r.render = (items, frameCtx) => {
    const t0 = performance.now()
    const out = render(items, frameCtx)
    counts.renderCpuMs.push(performance.now() - t0)
    counts.renders += 1
    return out
  }
}

function watchPresentedFrames(video: HTMLVideoElement) {
  const onFrame = () => {
    counts.videoFramesPresented += 1
    video.requestVideoFrameCallback(onFrame)
  }
  video.requestVideoFrameCallback(onFrame)
}

function countAnimationFrames() {
  counts.animationFrames += 1
  const ms = renderer?.lastGpuPassMs?.()
  if (ms !== null && ms !== undefined && Number.isFinite(ms)) counts.gpuPassMs.push(ms)
  requestAnimationFrame(countAnimationFrames)
}

function ProbeApp() {
  const drivers = useMemo(
    () =>
      Array.from({ length: cardCount }, (_, i) =>
        createDynamicManifestDriver(externalVideoManifest, [
          { kind: 'external-texture', textureBinding: 2, samplerBinding: 1, getSource: () => videos[i] ?? null },
        ]),
      ),
    [],
  )

  useEffect(() => {
    requestAnimationFrame(countAnimationFrames)
  }, [])

  return (
    <div style={{ width: 800, height: 460, background: '#111', position: 'relative' }}>
      <SurfaceCanvas
        id="import-cadence"
        frameloop="always"
        softwareRendering="page"
        lighting="none"
        style={{ position: 'absolute', inset: 0 }}
        onReady={(r) => {
          instrument(r)
          renderer = r
        }}
      >
        {drivers.map((driver, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: GAP + (i % 3) * (CARD_W + GAP),
              top: GAP + Math.floor(i / 3) * (CARD_H + GAP),
              width: CARD_W,
              height: CARD_H,
            }}
          >
            <Surface canvasId="import-cadence" inScene size={[CARD_W, CARD_H]} materialFactory={driver.factory}>
              <div style={{ width: CARD_W, height: CARD_H, background: '#111' }} />
            </Surface>
          </div>
        ))}
      </SurfaceCanvas>
    </div>
  )
}

async function startVideos() {
  for (let i = 0; i < cardCount; i++) {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.loop = true
    video.preload = 'auto'
    video.src = filmUrl
    videos.push(video)
    watchPresentedFrames(video)
  }
  await Promise.all(
    videos.map(
      (video, i) =>
        new Promise<void>((resolve, reject) => {
          video.addEventListener(
            'loadeddata',
            () => {
              video.currentTime = (i * 0.37) % Math.max(0.5, video.duration - 0.5)
              resolve()
            },
            { once: true },
          )
          video.addEventListener('error', () => reject(new Error(`video load failed: ${filmUrl}`)), { once: true })
        }),
    ),
  )
  await Promise.all(videos.map((video) => video.play()))
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? null
}

function summarize() {
  const cpu = [...counts.renderCpuMs].sort((a, b) => a - b)
  const repeatImport = [...counts.repeatImportMs].sort((a, b) => a - b)
  const newImport = [...counts.newImportMs].sort((a, b) => a - b)
  const gpu = [...counts.gpuPassMs].sort((a, b) => a - b)
  const perRender = (n: number) => (counts.renders > 0 ? Number((n / counts.renders).toFixed(3)) : null)
  const round = (n: number | null) => (n === null ? null : Number(n.toFixed(4)))
  return {
    cards: cardCount,
    animationFrames: counts.animationFrames,
    renders: counts.renders,
    importCalls: counts.importCalls,
    newExternalTextures: counts.newExternalTextures,
    externalBindGroups: counts.externalBindGroups,
    videoFramesPresented: counts.videoFramesPresented,
    perRender: {
      importCalls: perRender(counts.importCalls),
      newExternalTextures: perRender(counts.newExternalTextures),
      externalBindGroups: perRender(counts.externalBindGroups),
      videoFramesPresented: perRender(counts.videoFramesPresented),
    },
    renderCpuMs: {
      mean: round(cpu.length ? cpu.reduce((a, b) => a + b, 0) / cpu.length : null),
      p50: round(percentile(cpu, 0.5)),
      p95: round(percentile(cpu, 0.95)),
    },
    gpuPassMs: { samples: gpu.length, p50: round(percentile(gpu, 0.5)), p95: round(percentile(gpu, 0.95)) },
    importCpuMs: {
      repeatFrame: { samples: repeatImport.length, p50: round(percentile(repeatImport, 0.5)), p95: round(percentile(repeatImport, 0.95)) },
      newFrame: { samples: newImport.length, p50: round(percentile(newImport, 0.5)), p95: round(percentile(newImport, 0.95)) },
    },
  }
}

Object.assign(window, {
  __importCadence: {
    ready: () => Boolean(renderer) && videos.length === cardCount && videos.every((v) => !v.paused && v.readyState >= 2),
    crossOriginIsolated: () => globalThis.crossOriginIsolated,
    hardwareAdapter: () => (renderer ? !renderer.isFallbackAdapter : null),
    validationErrors: () => (renderer ? [...renderer.validationErrors] : []),
    reset() {
      counts.renders = 0
      counts.renderCpuMs = []
      counts.gpuPassMs = []
      counts.repeatImportMs = []
      counts.newImportMs = []
      counts.importCalls = 0
      counts.newExternalTextures = 0
      counts.externalBindGroups = 0
      counts.videoFramesPresented = 0
      counts.animationFrames = 0
    },
    summarize,
    pauseAll: () => videos.forEach((v) => v.pause()),
    playAll: () => Promise.all(videos.map((v) => v.play())),
  },
})

const root = document.getElementById('root')
if (!root) throw new Error('import cadence fixture needs a #root element')
createRoot(root).render(<ProbeApp />)
void startVideos()
