// Page buttons over a Surface canvas — one Surface at rest in the scene on
// either binding (`?binding=three|gpu`), under a full-page
// `pointerMode="surfaces"` canvas.
//
// `overlap` is page UI painted above the Surface, `clear` is page UI above the
// canvas with no Surface under it, and `content` is part of the Surface's own
// content. `window.__chrome` records what each heard from trusted input;
// run.mjs sends that input and judges the record. Nothing here dispatches an
// event.
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari'
import { Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

const onGpu = new URLSearchParams(window.location.search).get('binding') === 'gpu'

const BOX = { left: 60, top: 60, width: 320, height: 160 }
const PAGE_BUTTONS = {
  overlap: { left: 230, top: 110, width: 120, height: 60 },
  clear: { left: 60, top: 320, width: 120, height: 60 },
}
const PRESS_EVENTS = ['pointermove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'] as const

/** Trusted press events each page button heard, in order. */
const heard = { overlap: new Array<string>(), clear: new Array<string>() }

const chrome = {
  presentation: 'waiting',
  /** Clicks anywhere on the Surface's content, by any route. */
  surfaceClicks: 0,
  contentClicks: 0,
  /** Presses that began on the Surface's content, by any route. */
  surfacePresses: 0,
  heard,
  /** Set one frame after a page button first hears the mouse move over it. */
  rested: false,
}

declare global {
  interface Window {
    __chrome: typeof chrome
  }
}
window.__chrome = chrome

function listen(name: keyof typeof PAGE_BUTTONS) {
  return (button: HTMLButtonElement | null) => {
    if (!button) return
    const controller = new AbortController()
    for (const type of PRESS_EVENTS) {
      button.addEventListener(type, (event) => {
        if (!event.isTrusted) return
        if (type !== 'pointermove') chrome.heard[name].push(type)
        else requestAnimationFrame(() => { chrome.rested = true })
      }, { signal: controller.signal })
    }
    return () => controller.abort()
  }
}

const listeners = { overlap: listen('overlap'), clear: listen('clear') }

function present(presentation: SurfacePresentation) {
  chrome.presentation = presentation ?? 'waiting'
}

function App() {
  const content = (
    <div onPointerDown={() => { chrome.surfacePresses++ }} onClick={() => { chrome.surfaceClicks++ }} style={{ position: 'relative', width: BOX.width, height: BOX.height, background: '#e8e8f0' }}>
      <button id="content" style={{ position: 'absolute', left: 20, top: 50, width: 120, height: 60 }} onClick={() => { chrome.contentClicks++ }}>
        content
      </button>
    </div>
  )
  const canvasStyle = { position: 'fixed', inset: 0 } as const
  return (
    <>
      <div style={{ position: 'fixed', ...BOX }}>
        {onGpu
          ? <GpuSurface inScene exclusive placement="match-dom" pointerRoute="relay" onPresentationChange={present}>{content}</GpuSurface>
          : <Surface.Root inScene onPresentationChange={present}>
              <Surface.HTML>{content}</Surface.HTML>
              <Surface.Mesh pointerRoute="relay" />
            </Surface.Root>}
      </div>
      {onGpu
        ? <GpuSurfaceCanvas pointerMode="surfaces" softwareRendering="allow" style={canvasStyle} />
        : <SurfaceCanvas
            pointerMode="surfaces"
            softwareRendering="allow"
            frameloop="demand"
            orthographic
            camera={{ position: [0, 0, 20], near: 0.1, far: 100 }}
            gl={{ alpha: true }}
            style={canvasStyle}
            onCreated={(state) => state.gl.setClearAlpha(0)}
          />}
      {(['overlap', 'clear'] as const).map((name) => (
        <button key={name} id={name} ref={listeners[name]} style={{ position: 'fixed', zIndex: 1, ...PAGE_BUTTONS[name] }}>
          {name}
        </button>
      ))}
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('chrome-over-canvas: index.html has no #root element')
createRoot(root).render(<App />)
