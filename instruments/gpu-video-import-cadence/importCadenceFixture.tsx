// Video import cadence fixture — one SurfaceCanvas drawing N playing videos
// through `kind: 'external-texture'` or `kind: 'video-copy'` slots every frame,
// sampled `taps` times per pixel, with the device and renderer wrapped to count
// imports, copies, group-1 bind groups and render() CPU time. `slot=compare`
// alternates the two kinds over shared videos so a probe can compare their pixels.
// `shadow=bent` bends each card in its vertex shader and gives it a cast shadow,
// and counts the draws through the manifest's shadow-mask pipeline.
import { createRoot } from 'react-dom/client'
import { useEffect, useMemo } from 'react'
import {
  Surface,
  SurfaceCanvas,
  createDynamicManifestDriver,
  pageShadow,
  type GpuRenderer,
} from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'
import { afterEachRender, readCanvasRect } from '../canvasPixels'
import { videoManifest, type SlotKind } from './videoManifest'

const params = new URLSearchParams(window.location.search)
const filmUrl = params.get('film') ?? ''
const cardCount = Number(params.get('n') ?? '6')
const slotMode = params.get('slot') ?? 'external'
const taps = Number(params.get('taps') ?? '1')
const bent = params.get('shadow') === 'bent'
const BENT_ALTITUDE_PX = 40
const BENT_EFFECTS = [pageShadow()]
const isCompare = slotMode === 'compare'
const videoCount = isCompare ? Math.ceil(cardCount / 2) : cardCount
const MEDIA_FILTER: GPUFilterMode = params.get('filter') === 'nearest' ? 'nearest' : 'linear'
const CARD_W = Number(params.get('cardW') ?? '240')
const CARD_H = Number(params.get('cardH') ?? '135')
const GAP = 16
const COLUMNS = Math.min(3, cardCount)
const ROWS = Math.ceil(cardCount / COLUMNS)
const SCENE_W = GAP + COLUMNS * (CARD_W + GAP)
const SCENE_H = GAP + ROWS * (CARD_H + GAP)

function cardKind(i: number): SlotKind {
  if (isCompare) return i % 2 === 0 ? 'external' : 'copy'
  return slotMode === 'copy' ? 'copy' : 'external'
}

function cardVideo(i: number): HTMLVideoElement | null {
  return videos[isCompare ? Math.floor(i / 2) : i] ?? null
}

interface CadenceCounts {
  renders: number
  renderCpuMs: number[]
  gpuPassMs: number[]
  repeatImportMs: number[]
  newImportMs: number[]
  copyCpuMs: number[]
  importCalls: number
  copies: number
  newExternalTextures: number
  externalBindGroups: number
  group1BindGroups: number
  videoFramesPresented: number
  animationFrames: number
  shadowMaskDraws: number
}

const counts: CadenceCounts = {
  renders: 0,
  renderCpuMs: [],
  gpuPassMs: [],
  repeatImportMs: [],
  newImportMs: [],
  copyCpuMs: [],
  importCalls: 0,
  copies: 0,
  newExternalTextures: 0,
  externalBindGroups: 0,
  group1BindGroups: 0,
  videoFramesPresented: 0,
  animationFrames: 0,
  shadowMaskDraws: 0,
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
  const copyExternalImageToTexture = device.queue.copyExternalImageToTexture.bind(device.queue)
  device.queue.copyExternalImageToTexture = (source, destination, size) => {
    const extent: GPUExtent3D = Array.isArray(size) ? size : Symbol.iterator in size ? [...size] : size
    const t0 = performance.now()
    copyExternalImageToTexture(source, destination, extent)
    counts.copyCpuMs.push(performance.now() - t0)
    counts.copies += 1
  }
  const createBindGroup = device.createBindGroup.bind(device)
  device.createBindGroup = (desc) => {
    if (desc.layout !== r.surfaceBindGroupLayout) counts.group1BindGroups += 1
    for (const entry of desc.entries) {
      if (entry.resource instanceof GPUExternalTexture) {
        counts.externalBindGroups += 1
        break
      }
    }
    return createBindGroup(desc)
  }
  const maskPipelines = new WeakSet<GPURenderPipeline>()
  const createRenderPipelineAsync = device.createRenderPipelineAsync.bind(device)
  device.createRenderPipelineAsync = async (desc) => {
    const pipeline = await createRenderPipelineAsync(desc)
    if (desc.label?.endsWith('-shadow-mask')) maskPipelines.add(pipeline)
    return pipeline
  }
  const setPipeline = GPURenderPassEncoder.prototype.setPipeline
  GPURenderPassEncoder.prototype.setPipeline = function (pipeline) {
    if (maskPipelines.has(pipeline)) counts.shadowMaskDraws += 1
    setPipeline.call(this, pipeline)
  }
  const render = r.render.bind(r)
  r.render = (items, frameCtx, onSubmitted) => {
    const t0 = performance.now()
    const out = render(items, frameCtx, onSubmitted)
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

interface PassTimer {
  paused: boolean
  pending: number
  untimed: number
  onSample: ((ms: number | null) => void) | null
}

let untimedStart = 0

function getPassTimer(): PassTimer | null {
  // SAFETY: instruments/gpu-video-import-cadence/run.mjs installs window.passTimer before navigation.
  return (window as { passTimer?: PassTimer }).passTimer ?? null
}

function countAnimationFrames() {
  counts.animationFrames += 1
  requestAnimationFrame(countAnimationFrames)
}

function ProbeApp() {
  const drivers = useMemo(() => {
    const manifests = { external: videoManifest('external', taps, bent), copy: videoManifest('copy', taps, bent) }
    return Array.from({ length: cardCount }, (_, i) => {
      const kind = cardKind(i)
      const getSource = () => cardVideo(i)
      return createDynamicManifestDriver(manifests[kind], [
        kind === 'external'
          ? { kind: 'external-texture', textureBinding: 2, samplerBinding: 1, filter: MEDIA_FILTER, getSource }
          : { kind: 'video-copy', textureBinding: 2, samplerBinding: 1, filter: MEDIA_FILTER, getSource },
      ])
    })
  }, [])

  useEffect(() => {
    requestAnimationFrame(countAnimationFrames)
  }, [])

  return (
    <div style={{ width: SCENE_W, height: SCENE_H, background: '#111', position: 'relative' }}>
      <SurfaceCanvas
        id="import-cadence"
        frameloop="always"
        softwareRendering="page"
        lighting={bent ? 'studio' : 'none'}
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
              left: GAP + (i % COLUMNS) * (CARD_W + GAP),
              top: GAP + Math.floor(i / COLUMNS) * (CARD_H + GAP),
              width: CARD_W,
              height: CARD_H,
            }}
          >
            <Surface canvasId="import-cadence" inScene size={[CARD_W, CARD_H]} materialFactory={driver.factory} effects={bent ? BENT_EFFECTS : undefined} segments={bent ? [16, 4] : undefined} onFrame={bent ? (ctx) => ctx.setPose({ ...ctx.pose, z: BENT_ALTITUDE_PX }) : undefined}>
              <div style={{ width: CARD_W, height: CARD_H, background: '#111' }} />
            </Surface>
          </div>
        ))}
      </SurfaceCanvas>
    </div>
  )
}

async function startVideos() {
  for (let i = 0; i < videoCount; i++) {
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
  const copyCpu = [...counts.copyCpuMs].sort((a, b) => a - b)
  const perRender = (n: number) => (counts.renders > 0 ? Number((n / counts.renders).toFixed(3)) : null)
  const round = (n: number | null) => (n === null ? null : Number(n.toFixed(4)))
  return {
    cards: cardCount,
    animationFrames: counts.animationFrames,
    shadowMaskDraws: counts.shadowMaskDraws,
    renders: counts.renders,
    importCalls: counts.importCalls,
    newExternalTextures: counts.newExternalTextures,
    externalBindGroups: counts.externalBindGroups,
    copies: counts.copies,
    group1BindGroups: counts.group1BindGroups,
    videoFramesPresented: counts.videoFramesPresented,
    perRender: {
      importCalls: perRender(counts.importCalls),
      copies: perRender(counts.copies),
      group1BindGroups: perRender(counts.group1BindGroups),
      newExternalTextures: perRender(counts.newExternalTextures),
      externalBindGroups: perRender(counts.externalBindGroups),
      videoFramesPresented: perRender(counts.videoFramesPresented),
    },
    renderCpuMs: {
      mean: round(cpu.length ? cpu.reduce((a, b) => a + b, 0) / cpu.length : null),
      p50: round(percentile(cpu, 0.5)),
      p95: round(percentile(cpu, 0.95)),
    },
    gpuPassMs: {
      samples: gpu.length,
      untimed: (() => {
        const pt = getPassTimer()
        return pt ? pt.untimed - untimedStart : 0
      })(),
      p50: round(percentile(gpu, 0.5)),
      p95: round(percentile(gpu, 0.95)),
    },
    importCpuMs: {
      repeatFrame: { samples: repeatImport.length, p50: round(percentile(repeatImport, 0.5)), p95: round(percentile(repeatImport, 0.95)) },
      newFrame: { samples: newImport.length, p50: round(percentile(newImport, 0.5)), p95: round(percentile(newImport, 0.95)) },
    },
    copyCpuMs: { samples: copyCpu.length, p50: round(percentile(copyCpu, 0.5)), p95: round(percentile(copyCpu, 0.95)) },
  }
}

const CARD_INSET = 12

function cardRect(i: number, canvasHeight: number) {
  const left = GAP + (i % COLUMNS) * (CARD_W + GAP) + CARD_INSET
  const top = GAP + Math.floor(i / COLUMNS) * (CARD_H + GAP) + CARD_INSET
  const w = CARD_W - CARD_INSET * 2
  const h = CARD_H - CARD_INSET * 2
  return { x: left, yFromBottom: canvasHeight - top - h, w, h }
}

const PARITY_GRID = 5

function comparePairs(): Promise<{ gridMaxDiff: number; maxDiff: number; p99Diff: number; meanDiff: number; pairs: number }> {
  const canvas = [...document.querySelectorAll('canvas')].find((c) => c.width === SCENE_W && c.height === SCENE_H)
  if (!renderer || !canvas) return Promise.reject(new Error('compare needs a renderer and the scene canvas'))
  const target = renderer
  return new Promise((resolve) => {
    const undo = afterEachRender(target, () => {
      undo()
      let gridMaxDiff = 0
      let maxDiff = 0
      let sum = 0
      let n = 0
      const histogram = new Array<number>(256).fill(0)
      for (let i = 0; i + 1 < cardCount; i += 2) {
        const a = cardRect(i, canvas.height)
        const b = cardRect(i + 1, canvas.height)
        const pa = readCanvasRect(canvas, a.x, a.yFromBottom, a.w, a.h)
        const pb = readCanvasRect(canvas, b.x, b.yFromBottom, b.w, b.h)
        for (let p = 0; p < pa.length; p += 4) {
          for (let ch = 0; ch < 3; ch++) {
            const d = Math.abs((pa[p + ch] ?? 0) - (pb[p + ch] ?? 0))
            if (d > maxDiff) maxDiff = d
            sum += d
            n += 1
            histogram[d] = (histogram[d] ?? 0) + 1
          }
        }
        for (let gy = 0; gy < PARITY_GRID; gy++) {
          for (let gx = 0; gx < PARITY_GRID; gx++) {
            const p = (Math.floor(((gy + 0.5) / PARITY_GRID) * a.h) * a.w + Math.floor(((gx + 0.5) / PARITY_GRID) * a.w)) * 4
            for (let ch = 0; ch < 3; ch++) {
              gridMaxDiff = Math.max(gridMaxDiff, Math.abs((pa[p + ch] ?? 0) - (pb[p + ch] ?? 0)))
            }
          }
        }
      }
      let p99Diff = 0
      for (let seen = 0; p99Diff < 255 && seen + (histogram[p99Diff] ?? 0) < n * 0.99; p99Diff++) seen += histogram[p99Diff] ?? 0
      resolve({ gridMaxDiff, maxDiff, p99Diff, meanDiff: Number((sum / Math.max(1, n)).toFixed(2)), pairs: Math.floor(cardCount / 2) })
    })
  })
}

async function pauseAllAt(seconds: number) {
  await Promise.all(
    videos.map(
      (v) =>
        new Promise<void>((resolve) => {
          v.pause()
          v.addEventListener('seeked', () => resolve(), { once: true })
          v.currentTime = seconds
        }),
    ),
  )
}

Object.assign(window, {
  __importCadence: {
    ready: () => Boolean(renderer) && videos.length === videoCount && videos.every((v) => !v.paused && v.readyState >= 2),
    crossOriginIsolated: () => globalThis.crossOriginIsolated,
    hardwareAdapter: () => (renderer ? !renderer.isFallbackAdapter : null),
    validationErrors: () => (renderer ? [...renderer.validationErrors] : []),
    reset() {
      counts.renders = 0
      counts.renderCpuMs = []
      counts.gpuPassMs = []
      counts.repeatImportMs = []
      counts.newImportMs = []
      counts.copyCpuMs = []
      counts.importCalls = 0
      counts.copies = 0
      counts.newExternalTextures = 0
      counts.externalBindGroups = 0
      counts.group1BindGroups = 0
      counts.videoFramesPresented = 0
      counts.animationFrames = 0
      counts.shadowMaskDraws = 0
      const pt = getPassTimer()
      if (pt) {
        pt.paused = false
        untimedStart = pt.untimed
        pt.onSample = (ms) => {
          if (ms !== null && Number.isFinite(ms)) counts.gpuPassMs.push(ms)
        }
      }
    },
    stopGpuTiming() {
      const pt = getPassTimer()
      if (pt) {
        pt.onSample = null
        pt.paused = true
      }
    },
    summarize,
    pauseAll: () => videos.forEach((v) => v.pause()),
    pauseAllAt,
    comparePairs,
  },
})

const root = document.getElementById('root')
if (!root) throw new Error('import cadence fixture needs a #root element')
createRoot(root).render(<ProbeApp />)
void startVideos()
