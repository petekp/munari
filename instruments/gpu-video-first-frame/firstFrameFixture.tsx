// First video frame fixture — one SurfaceCanvas with one card on a `video-copy` or
// `external-texture` slot, timing from navigation start when the video can first be
// drawn (`loadeddata`) and when its picture first reaches the canvas. The picture
// counts as drawn once the card's pixels vary, which a transparent fallback or the
// flat card behind it never does.
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, createDynamicManifestDriver, type GpuRenderer } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'
import { afterEachRender, readCanvasRect } from '../canvasPixels'
import { videoManifest } from '../gpu-video-import-cadence/videoManifest'

const params = new URLSearchParams(window.location.search)
const filmUrl = params.get('film') ?? ''
const kind = params.get('slot') === 'external' ? 'external' : 'copy'
const CARD_W = 240
const CARD_H = 135
const PAD = 16
const SCENE_W = CARD_W + PAD * 2
const SCENE_H = CARD_H + PAD * 2
const VARIATION_FLOOR = 24
const SAMPLE = 64

interface FrameMarks {
  loaded: number | null
  firstRender: number | null
  firstPicture: number | null
}

const marks: FrameMarks = {
  loaded: null,
  firstRender: null,
  firstPicture: null,
}
let renderer: GpuRenderer | null = null

const video = document.createElement('video')
video.muted = true
video.playsInline = true
video.loop = true
video.preload = 'auto'
video.addEventListener(
  'loadeddata',
  () => {
    marks.loaded = performance.now()
    void video.play()
  },
  { once: true },
)
video.src = filmUrl

const driver = createDynamicManifestDriver(
  videoManifest(kind, 1),
  [
    kind === 'external'
      ? { kind: 'external-texture', textureBinding: 2, samplerBinding: 1, getSource: () => video }
      : { kind: 'video-copy', textureBinding: 2, samplerBinding: 1, getSource: () => video },
  ],
)

function cardShowsPicture(canvas: HTMLCanvasElement): boolean {
  const x = Math.round(PAD + (CARD_W - SAMPLE) / 2)
  const yFromBottom = Math.round(PAD + (CARD_H - SAMPLE) / 2)
  const pixels = readCanvasRect(canvas, x, yFromBottom, SAMPLE, SAMPLE)
  let low = 255
  let high = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const green = pixels[i + 1] ?? 0
    if (green < low) low = green
    if (green > high) high = green
  }
  return high - low > VARIATION_FLOOR
}

function watchRenders(r: GpuRenderer) {
  renderer = r
  const stop = afterEachRender(r, () => {
    const now = performance.now()
    marks.firstRender ??= now
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.width === SCENE_W && c.height === SCENE_H)
    if (!canvas || !cardShowsPicture(canvas)) return
    marks.firstPicture = now
    stop()
  })
}

Object.assign(window, {
  __firstFrame: {
    done: () => marks.firstPicture !== null,
    marks: () => ({ ...marks }),
    hardwareAdapter: () => (renderer ? !renderer.isFallbackAdapter : null),
    validationErrors: () => (renderer ? [...renderer.validationErrors] : []),
  },
})

const root = document.getElementById('root')
if (!root) throw new Error('first frame fixture needs a #root element')
createRoot(root).render(
  <div style={{ width: SCENE_W, height: SCENE_H, background: '#111', position: 'relative' }}>
    <SurfaceCanvas
      id="first-frame"
      frameloop="always"
      softwareRendering="page"
      lighting="none"
      style={{ position: 'absolute', inset: 0 }}
      onReady={watchRenders}
    >
      <div style={{ position: 'absolute', left: PAD, top: PAD, width: CARD_W, height: CARD_H }}>
        <Surface canvasId="first-frame" inScene size={[CARD_W, CARD_H]} materialFactory={driver.factory}>
          <div style={{ width: CARD_W, height: CARD_H, background: '#111' }} />
        </Surface>
      </div>
    </SurfaceCanvas>
  </div>,
)
