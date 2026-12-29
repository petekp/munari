// Native glass comparison — both renderers draw the full phone viewport first.
// All four views use the same crop. Switching never repositions the sample.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Press } from 'react'
import { followPress, type FollowedPress } from '@petepetrash/munari/gpu'
import config from './ios/specimens.json'
import './glassLabReference.css'

const layers = ['iOS', 'Munari', 'Difference'] as const
type Layer = (typeof layers)[number] | 'Background'
type Sample = (typeof config.objects)[number]
const shots = import.meta.glob<string>('./ios/*.png', { eager: true, query: '?url', import: 'default' })

function description(item: Sample, layer: Layer) {
  switch (layer) {
    case 'iOS':
      return config.system + ' Simulator · ' + item.ios + ' glass'
    case 'Munari':
      return 'Munari · ' + item.web + ' profile · WebGPU'
    case 'Difference':
      return 'Absolute RGB difference · Black means identical'
    case 'Background':
      return 'Shared backdrop · No glass'
  }
}

function drawDifference(canvas: HTMLCanvasElement, apple: HTMLImageElement, web: HTMLImageElement) {
  const { naturalWidth: w, naturalHeight: h } = apple
  if (!(w && h && w === web.naturalWidth && h === web.naturalHeight)) throw new Error('Capture dimensions differ')
  canvas.width = w
  canvas.height = h
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Canvas unavailable')
  const read = (source: HTMLImageElement) => {
    context.drawImage(source, 0, 0)
    return context.getImageData(0, 0, w, h)
  }
  const a = read(apple)
  const b = read(web)
  for (let i = 0; i < a.data.length; i += 4) {
    for (let j = i; j < i + 3; j++) a.data[j] = Math.abs(a.data[j] - b.data[j])
    a.data[i + 3] = 255
  }
  context.putImageData(a, 0, 0)
}

const magnification = 2.35

// Panning is independent of the active renderer. Reaching for a switch
// must not change which part of the rim is under inspection.
function usePan(zoomed: boolean) {
  const offset = useRef({ x: 0, y: 0 })
  const image = useRef<HTMLSpanElement>(null)
  const moved = useRef(false)
  const current = useRef<FollowedPress | null>(null)

  function moveTo(x: number, y: number) {
    offset.current = { x, y }
    if (image.current) image.current.style.transform = 'translate(' + x + '%,' + y + '%) scale(' + magnification + ')'
  }

  useLayoutEffect(() => {
    if (zoomed) moveTo(0, 0)
    else if (image.current) image.current.style.removeProperty('transform')
    return () => current.current?.cancel()
  }, [zoomed])

  function start(event: Press<HTMLButtonElement>) {
    moved.current = false
    if (!zoomed || !event.isPrimary || event.button !== 0 || current.current) return
    const { clientX, clientY, currentTarget } = event
    const { width, height } = currentTarget.getBoundingClientRect()
    const origin = offset.current
    const limit = (magnification - 1) * 50
    const clamp = (value: number) => Math.max(-limit, Math.min(limit, value))
    const press = followPress(event.nativeEvent, {
      move(point) {
        const dx = point.clientX - clientX,
          dy = point.clientY - clientY
        if (!moved.current && Math.hypot(dx, dy) < 3) return
        moved.current = true
        moveTo(clamp(origin.x + (100 * dx) / width), clamp(origin.y + (100 * dy) / height))
      },
      end(up) {
        current.current = null
        if (!up) moveTo(origin.x, origin.y)
      },
    })
    current.current = press
    press.capture(currentTarget)
  }

  return { start, image, moved }
}

function Captures({ item, layer, zoomed, swap }: { item: Sample; layer: Layer; zoomed: boolean; swap: () => void }) {
  const view = useRef<HTMLButtonElement>(null)
  const difference = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [failed, refuse] = useState(false)
  const [baseReady, showBase] = useState(false)
  const showingBase = layer === 'Background'
  const waiting = !ready || (showingBase && !baseReady)
  const pan = usePan(zoomed)
  const images: [Layer, string][] = [
    ['iOS', 'ios'],
    ['Munari', 'munari'],
  ]
  useLayoutEffect(() => {
    let current = true
    const container = view.current
    if (!container) return
    const targets = Array.from(container.querySelectorAll<HTMLImageElement>('img[data-render]'))
    void Promise.all(targets.map((image) => image.decode()))
      .then(() => {
        if (!current || !difference.current) return
        drawDifference(difference.current, targets[0], targets[1])
        setReady(true)
      })
      .catch(() => {
        if (current) refuse(true)
      })
    return () => {
      current = false
    }
  }, [])
  return (
    <div className="gl-capture-frame">
      <button
        type="button"
        ref={view}
        className="gl-capture"
        aria-label="Switch between iOS and Munari"
        aria-busy={waiting && !failed}
        onPointerDown={pan.start}
        onClick={(event) => {
          if (!event.detail || !pan.moved.current) swap()
        }}
        data-zoom={zoomed}
      >
        <span className="gl-recording" ref={pan.image} data-ready={!waiting}>
          {images.map(([key, image]) => (
            <img
              key={key}
              data-render={key}
              src={shots['./ios/' + item.key + '-' + image + '.png']}
              draggable="false"
              hidden={layer !== key}
              alt=""
            />
          ))}
          {(showingBase || baseReady) && (
            <img
              src={shots['./ios/' + item.key + '-background.png']}
              draggable="false"
              hidden={!showingBase}
              alt=""
              onLoad={() => showBase(true)}
              onError={() => refuse(true)}
            />
          )}
          <canvas hidden={layer !== 'Difference'} ref={difference} aria-hidden />
        </span>
        {waiting && <span role="status">{failed ? 'Couldn’t read the captures.' : 'Loading captures…'}</span>}
      </button>
    </div>
  )
}

function SampleIcon({ id }: { id: string }) {
  return (
    <svg width="25" height="20" viewBox="0 0 28 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.45">
      {id === 'add' ? (
        <>
          <circle cx="14" cy="10" r="8" />
          <path d="M10 10H18M14 6V14" />
        </>
      ) : (
        <rect x="1" y="3.6" width="26" height="12.8" rx="6.4" />
      )}
      {id === 'toolbar' && <path d="M8 10h.01M14 10h.01M20 10h.01" strokeWidth="2.6" strokeLinecap="round" />}
    </svg>
  )
}

export default function GlassLabReference() {
  const [pick, select] = useState(0)
  const [side, render] = useState<'iOS' | 'Munari'>('iOS')
  const [overlay, inspect] = useState<'Background' | 'Difference' | null>(null)
  const layer = overlay ?? side
  const [zoomed, zoom] = useState(false)
  const item = config.objects[pick]
  const swap = () => {
    inspect(null)
    render((previous) => (previous === 'iOS' ? 'Munari' : 'iOS'))
  }
  const show = (key: Layer) => {
    if (key === 'iOS' || key === 'Munari') {
      inspect(null)
      render(key)
    } else {
      inspect((previous) => (previous === key ? null : key))
    }
  }
  const background = () => show('Background')
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.repeat)
        return
      const k = event.key.toLowerCase()
      if (k === '1' || k === '2' || k === '3') select(Number(k) - 1)
      else if (k === 'd') show('Difference')
      else if (k === 'b') background()
      else if (k === 'z') zoom((prev) => !prev)
      else if (k === 'arrowleft' || k === 'arrowright') {
        event.preventDefault()
        select((i) => (i + (k === 'arrowleft' ? -1 : 1) + config.objects.length) % config.objects.length)
      } else if (k === ' ') {
        event.preventDefault()
        swap()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return (
    <section className="gl-comparison" aria-label="Compare captured glass">
      <div className="gl-samples" role="group" aria-label="Reference element">
        {config.objects.map((sample, i) => (
          <button
            key={sample.key}
            type="button"
            onClick={() => select(i)}
            title={sample.title + ' (' + (i + 1) + ')'}
            aria-pressed={pick === i}
          >
            <SampleIcon id={sample.key} />
            {sample.title}
          </button>
        ))}
      </div>
      <div className="gl-proof">
        <Captures key={item.key} item={item} layer={layer} swap={swap} zoomed={zoomed} />
      </div>
      <footer className="gl-switcher">
        <p className="gl-layer" aria-live="polite">
          {description(item, layer)}
        </p>
        <div className="gl-bar" role="group" aria-label="Capture">
          {layers.map((key) => (
            <button key={key} type="button" className="gl-profile" aria-pressed={layer === key} onClick={() => show(key)}>
              {key}
            </button>
          ))}
          <span className="gl-rule" />
          <button
            type="button"
            className="gl-action"
            aria-label="Backdrop without glass"
            title="Show backdrop (B)"
            aria-pressed={layer === 'Background'}
            onClick={background}
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
              aria-hidden
            >
              <path d="M2 12Q12-4 22 12Q12 28 2 12Z" />
              <circle cx="12" cy="12" r="3.4" />
            </svg>
          </button>
          <button
            type="button"
            className="gl-action"
            aria-label="Zoom"
            title="Zoom (Z)"
            aria-pressed={zoomed}
            onClick={() => zoom(!zoomed)}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              aria-hidden
            >
              <circle cx="10" cy="10" r="7.3" />
              <path d="M15.5 15.5 21 21M7 10h6" />
              {!zoomed && <path d="M10 7v6" />}
            </svg>
          </button>
        </div>
        <p className="gl-instruction">
          <span className="gl-desktop-instruction">
            {zoomed
              ? 'Drag to inspect · Click or press Space to switch'
              : 'Click the image or press Space to switch captures'}
          </span>
          <span className="gl-touch-instruction">
            {zoomed ? 'Drag to inspect · Tap to switch' : 'Tap the image to switch captures'}
          </span>
        </p>
      </footer>
    </section>
  )
}
