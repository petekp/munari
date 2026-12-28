// Fixture for probe:gpu-direct-media — tests direct media capture (<img>,
// <video>), CORS taint & ACAO refusal, WebGL canvas refusal, sizing, style
// allowlist, calc() object-position, photo scaling, pointer clicks/hover,
// accessibility names, live content swaps, and ancestor data-theme updates.
import '@petepetrash/munari/style.css'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import {
  Surface,
  SurfaceCanvas,
  getGpuHostStats,
  paintStats,
  supportsCapture,
  type SurfaceStatus,
} from '@petepetrash/munari/gpu'

const params = new URLSearchParams(location.search)
const USE_SNAPDOM = params.get('snapdom') === '1'
if (USE_SNAPDOM) enableSnapdomCapture()

function makeTestImageDataUrl(): string {
  const c = document.createElement('canvas')
  c.width = 240
  c.height = 120
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('2d context unavailable')
  ctx.clearRect(0, 0, 240, 120)
  ctx.fillStyle = '#e03131'
  ctx.fillRect(0, 0, 120, 60)
  ctx.fillStyle = '#2f9e44'
  ctx.fillRect(120, 0, 120, 60)
  ctx.fillStyle = '#1971c2'
  ctx.fillRect(0, 60, 120, 60)
  ctx.fillStyle = 'rgba(250, 176, 5, 0.5)'
  ctx.fillRect(120, 60, 120, 60)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(10, 10, 24, 24)
  ctx.fillStyle = '#000000'
  ctx.fillRect(206, 86, 24, 24)
  return c.toDataURL('image/png')
}

function makeSolidImageDataUrl(hex: string, w = 120, h = 80): string {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('2d context unavailable')
  ctx.fillStyle = hex
  ctx.fillRect(0, 0, w, h)
  return c.toDataURL('image/png')
}

function makePhotoDataUrl(w: number, h: number): string {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('2d context unavailable')
  const img = ctx.createImageData(w, h)
  let s = 7
  for (let j = 0; j < h; j += 1) {
    for (let i = 0; i < w; i += 1) {
      s = (s * 1103515245 + 12345) & 0x7fffffff
      const k = (j * w + i) * 4
      const line = (i + j) % 9 < 2 || Math.hypot(i - w / 2, j - h / 2) % 11 < 3 ? 200 : 40
      img.data[k] = line + (s % 40)
      img.data[k + 1] = (i / w) * 200 + (s % 30)
      img.data[k + 2] = (j / h) * 200
      img.data[k + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return c.toDataURL('image/png')
}

interface ProbeApi {
  readonly setImgInScene: (v: boolean) => void
  readonly setImgStyle: (
    fit: NonNullable<CSSProperties['objectFit']>,
    pos: string,
    radius: number,
    extra?: CSSProperties,
  ) => void
  readonly setSmallInScene: (v: boolean) => void
  readonly setInlineInScene: (v: boolean) => void
  readonly setPhotoMode: (mode: 'big' | 'small') => void
  readonly setPhotoInScene: (v: boolean) => void
  readonly setStyleTest: (inScene: boolean, extra: CSSProperties) => void
  readonly setSwapMode: (mode: 'red' | 'blue' | 'caption' | 'shadow') => void
  readonly setDynamicStyle: (fit: NonNullable<CSSProperties['objectFit']>, radius: number) => void
  readonly setAncestorClass: (on: boolean) => void
  readonly setVideoInScene: (v: boolean) => void
  readonly setVideoColor: (hex: string) => void
  readonly pauseVideo: () => void
  readonly playVideo: () => void
  readonly setCorsUrl: (url: string) => void
  readonly setCorsAcaoUrl: (url: string) => void
  readonly clicks: () => string[]
  readonly clearClicks: () => void
  readonly statusOf: (key: string) => SurfaceStatus | null
  readonly captureSupported: () => boolean
  readonly hostStats: () => ReturnType<typeof getGpuHostStats>
  readonly paints: () => ReturnType<typeof paintStats>
  readonly boxOf: (id: string) => { x: number; y: number; w: number; h: number } | null
}

declare global {
  interface Window {
    __directMediaProbe?: ProbeApi
  }
}

const TEST_IMG_URL = makeTestImageDataUrl()
const RED_IMG_URL = makeSolidImageDataUrl('#e03131')
const BLUE_IMG_URL = makeSolidImageDataUrl('#1971c2')
const PHOTO_BIG_URL = makePhotoDataUrl(1800, 1200)
const PHOTO_SMALL_URL = makePhotoDataUrl(120, 80)

const PROBE_CSS = `
  .ancestor-styled .dyn-target {
    object-fit: contain !important;
    border-radius: 28px !important;
  }
  [data-theme="dark"] .theme-target {
    object-fit: contain !important;
  }
`

function App() {
  const [imgInScene, setImgInScene] = useState(false)
  const [fit, setFit] = useState<NonNullable<CSSProperties['objectFit']>>('fill')
  const [pos, setPos] = useState('50% 50%')
  const [radius, setRadius] = useState(0)
  const [imgExtra, setImgExtra] = useState<CSSProperties>({})

  const [smallInScene, setSmallInScene] = useState(false)
  const [inlineInScene, setInlineInScene] = useState(false)
  const [photoMode, setPhotoMode] = useState<'big' | 'small'>('big')
  const [photoInScene, setPhotoInScene] = useState(false)

  const [styleInScene, setStyleInScene] = useState(false)
  const [styleExtra, setStyleExtra] = useState<CSSProperties>({})

  const [swapMode, setSwapMode] = useState<'red' | 'blue' | 'caption' | 'shadow'>('red')

  const [dynFit, setDynFit] = useState<NonNullable<CSSProperties['objectFit']>>('fill')
  const [dynRadius, setDynRadius] = useState(0)
  const [ancestorOn, setAncestorOn] = useState(false)

  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const videoElRef = useRef<HTMLVideoElement | null>(null)
  const videoSourceRef = useRef<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; stream: MediaStream } | null>(null)
  const [videoInScene, setVideoInScene] = useState(true)
  const [corsUrl, setCorsUrl] = useState('')
  const [corsAcaoUrl, setCorsAcaoUrl] = useState('')
  const clicksRef = useRef<string[]>([])

  const statusesRef = useRef<Record<string, SurfaceStatus | null>>({
    img: null,
    small: null,
    inline: null,
    photo: null,
    style: null,
    swap: null,
    dyn: null,
    theme: null,
    webgl: null,
    video: null,
    cors: null,
    corsAcao: null,
    html: null,
  })
  const record = (key: string) => (status: SurfaceStatus) => {
    statusesRef.current[key] = status
  }

  useEffect(() => {
    const cv = webglCanvasRef.current
    if (!cv) return
    const gl = cv.getContext('webgl2', { preserveDrawingBuffer: false })
    if (!gl) return
    gl.clearColor(1, 0, 1, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }, [])

  useEffect(() => {
    const vid = videoElRef.current
    if (!vid) return
    const src = document.createElement('canvas')
    src.width = 120
    src.height = 80
    const ctx = src.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#e03131'
    ctx.fillRect(0, 0, 120, 80)
    const stream = src.captureStream(30)
    videoSourceRef.current = { canvas: src, ctx, stream }
    vid.srcObject = stream
    void vid.play().catch(() => {})
    return () => {
      for (const track of stream.getTracks()) track.stop()
      videoSourceRef.current = null
    }
  }, [])

  useEffect(() => {
    window.__directMediaProbe = {
      setImgInScene,
      setImgStyle: (nextFit, nextPos, nextRadius, extra = {}) => {
        setFit(nextFit)
        setPos(nextPos)
        setRadius(nextRadius)
        setImgExtra(extra)
      },
      setSmallInScene,
      setInlineInScene,
      setPhotoMode,
      setPhotoInScene,
      setStyleTest: (nextInScene, extra) => {
        setStyleInScene(nextInScene)
        setStyleExtra(extra)
      },
      setSwapMode,
      setDynamicStyle: (nextFit, nextRadius) => {
        setDynFit(nextFit)
        setDynRadius(nextRadius)
      },
      setAncestorClass: setAncestorOn,
      setVideoInScene,
      setVideoColor: (hex) => {
        const s = videoSourceRef.current
        if (!s) return
        s.ctx.fillStyle = hex
        s.ctx.fillRect(0, 0, s.canvas.width, s.canvas.height)
      },
      pauseVideo: () => {
        videoElRef.current?.pause()
      },
      playVideo: () => {
        void videoElRef.current?.play().catch(() => {})
      },
      setCorsUrl,
      setCorsAcaoUrl,
      clicks: () => [...clicksRef.current],
      clearClicks: () => { clicksRef.current.length = 0 },
      statusOf: (key) => statusesRef.current[key] ?? null,
      captureSupported: () => supportsCapture(),
      hostStats: () => getGpuHostStats('dm-probe'),
      paints: () => paintStats(),
      boxOf: (id) => {
        const el = document.getElementById(id)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { x: r.left, y: r.top, w: r.width, h: r.height }
      },
    }
  }, [])

  return (
    <div style={{ margin: 0, padding: 20, background: '#20242c', minHeight: '100vh', color: '#fff', fontFamily: 'sans-serif' }}>
      <style>{PROBE_CSS}</style>
      <SurfaceCanvas id="dm-probe" softwareRendering="allow" style={{ position: 'relative', width: 980, height: 760 }}>
        {/* 1. Image pixel parity, pointer click/cursor, and alt text */}
        <div
          id="slot-img"
          onClick={() => clicksRef.current.push('img-parent')}
          style={{ position: 'absolute', left: 20, top: 20, width: 180, height: 180 }}
        >
          <Surface canvasId="dm-probe" inScene={imgInScene} size={[180, 180]} onStatusChange={record('img')}>
            <img
              src={TEST_IMG_URL}
              alt="A named probe photo"
              onClick={() => clicksRef.current.push('img')}
              style={{
                width: 180,
                height: 180,
                boxSizing: 'border-box',
                display: 'block',
                cursor: 'pointer',
                background: '#1e293b',
                objectFit: fit,
                objectPosition: pos,
                borderRadius: radius,
                ...imgExtra,
              }}
            />
          </Surface>
        </div>

        {/* 2. Small non-filling image inside larger Surface */}
        <div id="slot-small" style={{ position: 'absolute', left: 220, top: 20, width: 220, height: 140 }}>
          <Surface canvasId="dm-probe" inScene={smallInScene} size={[220, 140]} onStatusChange={record('small')}>
            <img src={TEST_IMG_URL} alt="small" style={{ width: 100, height: 80, display: 'block', background: '#1e293b' }} />
          </Surface>
        </div>

        {/* 3. Inline image with baseline line-box gap underneath (auto-sized Surface) */}
        <div id="slot-inline" style={{ position: 'absolute', left: 460, top: 20, lineHeight: '28px', fontSize: 16 }}>
          <Surface canvasId="dm-probe" inScene={inlineInScene} onStatusChange={record('inline')}>
            <img src={TEST_IMG_URL} alt="inline" style={{ width: 100, height: 60, display: 'inline', background: '#1e293b' }} />
          </Surface>
        </div>

        {/* 4. Video live stream, pointer click/cursor, aria-label, pause idle-zero */}
        <div
          id="slot-video"
          onClick={() => clicksRef.current.push('video-parent')}
          style={{ position: 'absolute', left: 600, top: 20, width: 120, height: 80 }}
        >
          <Surface canvasId="dm-probe" inScene={videoInScene} size={[120, 80]} onStatusChange={record('video')}>
            <video
              ref={videoElRef}
              aria-label="Live probe video"
              onClick={() => clicksRef.current.push('video')}
              muted
              playsInline
              autoPlay
              style={{ width: 120, height: 80, display: 'block', cursor: 'pointer' }}
            />
          </Surface>
        </div>

        {/* 5. Cross-origin tainted image (must refuse cleanly, stay on page) */}
        {corsUrl && (
          <div id="slot-cors" style={{ position: 'absolute', left: 760, top: 20, width: 80, height: 80 }}>
            <Surface canvasId="dm-probe" inScene={true} size={[80, 80]} onStatusChange={record('cors')}>
              <img src={corsUrl} alt="cors" style={{ width: 80, height: 80, display: 'block', background: '#0ea5e9' }} />
            </Surface>
          </div>
        )}

        {/* 5b. Cross-origin ACAO:* image with no crossorigin attribute */}
        {corsAcaoUrl && (
          <div id="slot-cors-acao" style={{ position: 'absolute', left: 860, top: 20, width: 80, height: 80 }}>
            <Surface canvasId="dm-probe" inScene={true} size={[80, 80]} onStatusChange={record('corsAcao')}>
              <img src={corsAcaoUrl} alt="cors-acao" style={{ width: 80, height: 80, display: 'block', background: '#0ea5e9' }} />
            </Surface>
          </div>
        )}

        {/* 6. Style allowlist refusal probe */}
        <div id="slot-style" style={{ position: 'absolute', left: 20, top: 230, width: 120, height: 90 }}>
          <Surface canvasId="dm-probe" inScene={styleInScene} size={[120, 90]} onStatusChange={record('style')}>
            <img src={RED_IMG_URL} alt="style" style={{ width: 120, height: 90, boxSizing: 'border-box', display: 'block', ...styleExtra }} />
          </Surface>
        </div>

        {/* 7. Live content swap & added caption / dynamic box-shadow */}
        <div id="slot-swap" style={{ position: 'absolute', left: 180, top: 230, width: 120, height: 110 }}>
          <Surface canvasId="dm-probe" inScene={true} size={[120, 110]} onStatusChange={record('swap')}>
            {swapMode === 'red' && <img key="a" src={RED_IMG_URL} alt="red" style={{ width: 120, height: 80, display: 'block' }} />}
            {swapMode === 'blue' && <img key="b" src={BLUE_IMG_URL} alt="blue" style={{ width: 120, height: 80, display: 'block' }} />}
            {swapMode === 'caption' && (
              <>
                <img key="a" src={RED_IMG_URL} alt="red" style={{ width: 120, height: 80, display: 'block' }} />
                <p style={{ margin: 0, height: 24, fontSize: 12, lineHeight: '24px' }}>Caption</p>
              </>
            )}
            {swapMode === 'shadow' && (
              <img key="a" src={RED_IMG_URL} alt="red" style={{ width: 120, height: 80, display: 'block', boxShadow: '0 8px 16px rgba(0,0,0,0.6)' }} />
            )}
          </Surface>
        </div>

        {/* 8. Style-only live update (inline style + ancestor class) */}
        <div id="slot-dyn" className={ancestorOn ? 'ancestor-styled' : ''} style={{ position: 'absolute', left: 340, top: 230, width: 160, height: 160 }}>
          <Surface canvasId="dm-probe" inScene={true} size={[160, 160]} onStatusChange={record('dyn')}>
            <img
              className="dyn-target"
              src={TEST_IMG_URL}
              alt="dyn"
              style={{ width: 160, height: 160, display: 'block', background: '#1e293b', objectFit: dynFit, borderRadius: dynRadius }}
            />
          </Surface>
        </div>

        {/* 9. WebGL2 canvas without preserveDrawingBuffer (must refuse cleanly) */}
        <div id="slot-webgl" style={{ position: 'absolute', left: 540, top: 230, width: 100, height: 100 }}>
          <Surface canvasId="dm-probe" inScene={true} size={[100, 100]} onStatusChange={record('webgl')}>
            <canvas ref={webglCanvasRef} width={100} height={100} style={{ width: 100, height: 100, display: 'block' }} />
          </Surface>
        </div>

        {/* 10. Plain non-media HTML */}
        <div id="slot-html" style={{ position: 'absolute', left: 20, top: 430, width: 180, height: 60 }}>
          <Surface canvasId="dm-probe" inScene={true} size={[180, 60]} onStatusChange={record('html')}>
            <div style={{ width: 180, height: 60, background: '#334155', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <button type="button">Plain HTML</button>
            </div>
          </Surface>
        </div>

        {/* 11. High-frequency photo scaling (1800x1200 down, 120x80 up -> 300x200) */}
        <div id="slot-photo" style={{ position: 'absolute', left: 240, top: 430, width: 300, height: 200 }}>
          <Surface canvasId="dm-probe" inScene={photoInScene} size={[300, 200]} onStatusChange={record('photo')}>
            <img
              src={photoMode === 'big' ? PHOTO_BIG_URL : PHOTO_SMALL_URL}
              alt="photo-scale"
              style={{ width: 300, height: 200, display: 'block', objectFit: 'fill', background: '#335' }}
            />
          </Surface>
        </div>

        {/* 12. Ancestor data-theme="dark" on <html> */}
        <div id="slot-theme" style={{ position: 'absolute', left: 580, top: 430, width: 160, height: 160 }}>
          <Surface canvasId="dm-probe" inScene={true} size={[160, 160]} onStatusChange={record('theme')}>
            <img
              className="theme-target"
              src={TEST_IMG_URL}
              alt="theme-target"
              style={{ width: 160, height: 160, display: 'block', background: '#1e293b' }}
            />
          </Surface>
        </div>
      </SurfaceCanvas>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
