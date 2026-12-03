import { useEffect, useMemo, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { GpuRenderer, SurfaceStatus, MaterialManifest } from '@petepetrash/munari/gpu'

const id = 'comparison'
const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))

type Runtime = typeof import('@petepetrash/munari/gpu')
interface TrialState {
  counters: number[]
  status: (SurfaceStatus | null)[]
  errors: string[]
  renderer?: GpuRenderer
}

async function loadMode(mode: string) {
  if (!['native', 'identity', 'amber'].includes(mode)) throw Error('Unknown video mode')
  const gpu = mode === 'native' ? null : await import('@petepetrash/munari/gpu')
  let engine = 'native-video'
  if (gpu) {
    const { enableSnapdomCapture } = await import('@petepetrash/munari/snapdom')
    enableSnapdomCapture()
    engine = gpu.captureEngine().name
  }
  const manifest = gpu
    ? (await import('../../gpu-video-import-cadence/videoManifest')).videoManifest('external', 1)
    : null
  if (manifest && mode === 'amber') {
    const original = 'return vec4f(c.rgb * c.a, c.a);'
    if (!manifest.wgsl.includes(original)) throw Error('Missing identity video output')
    const amber =
      'if (uv.y < 0.18) { return vec4f(c.rgb*c.a,c.a); } let luma=dot(c.rgb,vec3f(0.299,0.587,0.114)); return vec4f(luma,luma*0.62,luma*0.16,1.0);'
    Object.assign(manifest, { name: 'comparison-amber', wgsl: manifest.wgsl.replace(original, amber) })
  }
  return { gpu, engine, manifest }
}

function mountCards(gpu: Runtime | null, manifest: MaterialManifest | null, state: TrialState) {
  const { counters, status, errors } = state
  function Card({ row }: { row: number }) {
    const source = useRef<HTMLVideoElement>(null)
    const driver = useMemo(
      () =>
        gpu && manifest
          ? gpu.createDynamicManifestDriver(manifest, [
              {
                kind: 'external-texture',
                textureBinding: 2,
                samplerBinding: 1,
                getSource: () => source.current,
              },
            ])
          : null,
      [],
    )
    useEffect(() => {
      const video = source.current
      if (!video?.requestVideoFrameCallback) return
      let callback = 0
      const frame: VideoFrameRequestCallback = (_t, meta) => {
        counters[row] = meta.presentedFrames
        gpu?.requestGpuFrame(id)
        callback = video.requestVideoFrameCallback(frame)
      }
      callback = video.requestVideoFrameCallback(frame)
      return () => video.cancelVideoFrameCallback(callback)
    }, [row])
    return (
      <article>
        <h2>Card {row + 1}</h2>
        <div className="movie">
          <video
            ref={source}
            width={320}
            height={180}
            src="./comparison.mp4"
            muted
            autoPlay
            playsInline
            loop
            aria-label={`Video ${row + 1}`}
          />
          <div className="plane">
            {gpu && driver && (
              <gpu.Surface
                canvasId={id}
                inScene
                refresh="manual"
                pointerEvents="none"
                materialFactory={driver.factory}
                onStatusChange={(s) => {
                  status[row] = s
                }}
              >
                <div className="anchor" />
              </gpu.Surface>
            )}
          </div>
        </div>
      </article>
    )
  }
  const root = document.getElementById('root')
  if (!root) throw Error('Missing movie list mount')
  const list = (
    <main id="list">
      {counters.map((_, row) => (
        <Card key={row} row={row} />
      ))}
    </main>
  )
  createRoot(root).render(
    gpu ? (
      <gpu.SurfaceCanvas
        id={id}
        lighting="none"
        style={{ height: '100%' }}
        onReady={(r) => {
          state.renderer = r
        }}
        onRendererLost={(e) => errors.push(e)}
      >
        {list}
      </gpu.SurfaceCanvas>
    ) : (
      <div className="host">{list}</div>
    ),
  )
}

async function awaitReady(state: TrialState, enhanced: boolean) {
  const { counters, status } = state
  const deadline = performance.now() + 20000
  const ready = () =>
    counters.slice(0, 2).every((n) => n >= 3) &&
    (!enhanced || (state.renderer && status.slice(0, 2).every((s) => s?.presentation === 'scene')))
  while (!ready() && performance.now() < deadline) await nextFrame()
  if (!ready()) throw Error('Visible players or scene did not start: ' + JSON.stringify({ counters, status }))
  if (state.renderer?.isFallbackAdapter) throw Error('Fallback GPU')
}

function observedList(enhanced: boolean) {
  const scroller = document.getElementById('list')
  if (!scroller) throw Error('Missing scroll container')
  const videos = [...scroller.querySelectorAll('video')]
  const canvas = scroller.parentElement?.querySelector(':scope > canvas')
  if (enhanced && !(canvas instanceof HTMLCanvasElement)) throw Error('Missing GPU canvas')
  if (!enhanced && document.querySelector('canvas')) throw Error('Native comparison contains a canvas')
  return { scroller, videos, canvas: canvas instanceof HTMLCanvasElement ? canvas : null }
}

async function pictureObserver(verify: boolean, list: ReturnType<typeof observedList>, state: TrialState) {
  const { scroller, videos, canvas } = list
  const { counters, renderer } = state
  const pictures: {
    at: number
    top: number
    rows: { row: number; code: number | null; color: string; source: number }[]
  }[] = []
  let read: (() => void) | undefined
  let detach: (() => void) | undefined
  if (verify) {
    const sample = (await import('./comparisonPicture')).makePictureReader()
    let last = -Infinity
    read = () => {
      const now = performance.now()
      if (now - last < 150) return
      last = now
      pictures.push({ at: now, top: scroller.scrollTop, rows: sample(videos, canvas, counters, scroller) })
    }
    if (renderer) detach = (await import('../../canvasPixels')).afterEachRender(renderer, read)
  }
  return { pictures, readNative: canvas ? undefined : read, detach }
}

async function scrollTrip(scroller: HTMLElement, readNative?: () => void) {
  const frames: number[][] = []
  const started = await nextFrame()
  const leg = 1650
  const distance = scroller.scrollHeight - scroller.clientHeight
  if (distance <= 100) throw Error('Insufficient travel')
  let time = started
  do {
    const fraction = Math.min(2, (time - started) / leg)
    scroller.scrollTop = Math.round(distance * (fraction <= 1 ? fraction : 2 - fraction))
    frames.push([time - started, scroller.scrollTop])
    readNative?.()
    time = await nextFrame()
  } while (time - started < 2 * leg)
  scroller.scrollTop = 0
  frames.push([time - started, scroller.scrollTop])
  return { frames, distance }
}

export async function runComparison(
  mode: string,
  verify: boolean,
  diagnose: (name: string, detail?: string) => void,
) {
  const { gpu, engine, manifest } = await loadMode(mode)
  const state: TrialState = {
    counters: Array<number>(8).fill(0),
    status: Array<SurfaceStatus | null>(8).fill(null),
    errors: [],
  }
  const { counters, status, errors } = state
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) errors.push('document hidden')
  })
  window.addEventListener('error', (e) => {
    if (e.message) errors.push(e.message)
  })
  window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)))
  mountCards(gpu, manifest, state)
  diagnose('waiting for visible movie frames', mode)
  await awaitReady(state, gpu !== null)
  diagnose('warming up', mode)
  const list = observedList(gpu !== null)
  const { pictures, readNative, detach } = await pictureObserver(verify, list, state)
  await new Promise((resolve) => setTimeout(resolve, 450))
  const startCounters = [...counters]
  const startDraws = gpu?.getGpuHostStats(id).renderCount ?? 0
  const { frames, distance } = await scrollTrip(list.scroller, readNative)
  detach?.()
  const videos = list.videos
  const renderer = state.renderer
  const box = videos[0]?.getBoundingClientRect()
  return {
    mode,
    verify,
    frames,
    pictures,
    startCounters,
    endCounters: [...counters],
    distance,
    viewport: [innerWidth, innerHeight, devicePixelRatio],
    outputSize: [box?.width, box?.height],
    videoCount: videos.length,
    nativeHit: !gpu && videos[0] === document.elementFromPoint((box?.left ?? 0) + 20, (box?.top ?? 0) + 20),
    renderCount: (gpu?.getGpuHostStats(id).renderCount ?? 0) - startDraws,
    engine,
    adapterFallback: renderer?.isFallbackAdapter ?? null,
    issues: [...errors, ...(renderer?.validationErrors ?? []).map(String)],
    clock: performance.timeOrigin,
    secure: isSecureContext,
    sceneRows: status.map((s) => s?.presentation === 'scene'),
  }
}
