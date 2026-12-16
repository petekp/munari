// Canvas move fixture — a /gpu Surface on its default pointer route, in a
// canvas that stands in page flow below a spacer. `?tall` makes the canvas
// taller than the viewport, so its scroll window is active and a scroll moves
// it with the page. `?move` lays two canvases over one box and declares the
// Surface beside them, so a `canvasId` change moves it from one to the other.
// `?engine=snapdom` captures with snapDOM instead of HTML-in-canvas.
// `?viewport` stands an empty /gpu canvas and a three.js canvas in page flow
// below the spacer, and reports what each binding's `getCanvasViewport` reads.
// The perspective three.js canvas reads its viewport in a frame callback, as a
// scene that places objects by it does, and counts the frames it runs.
//
// `canvasMoveCheck.mjs` serves this page in `gate:gpu`, moves the canvas or
// the slot without a draw, and clicks where the button is drawn.

import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { getCanvasViewport as getSceneViewport, SurfaceCanvas as SceneCanvas, useCanvasFrame } from '@petepetrash/munari'
import { getCanvasViewport, getGpuHostStats, Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

const W = 320
const H = 200
const params = new URLSearchParams(location.search)
const tall = params.has('tall')
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const MOVE_CANVASES = ['move-a', 'move-b'] as const
const clicks: boolean[] = []
let statsCanvas: string = params.has('move') ? MOVE_CANVASES[0] : ''
// What onPresentationChange last reported: the page until the Surface reports.
let presentation: SurfacePresentation = 'page'
const presentations: SurfacePresentation[] = []
const proof = {
  ready: false,
  get presentation() { return presentation },
  set presentation(next: SurfacePresentation) {
    presentation = next
    presentations.push(next)
  },
  /** Every presentation the Surface reported, in order. */
  presentations,
  clicks,
  lift: () => {},
  remove: () => {},
  moveTo: (_canvasId: string) => {},
  /** Moves the Surface in this task and reports, before the paint, whether its page slot shows and holds its content. */
  moveNow: (_canvasId: string) => ({ slotShown: false, holdsContent: false }),
  slotState() {
    const slot = document.querySelector<HTMLElement>('#slot [data-gpu-page-slot]')
    const content = document.getElementById('btn')
    const holdsContent = Boolean(content && slot?.contains(content))
    return { slotShown: holdsContent && Boolean(content?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })), holdsContent }
  },
  stats: () => getGpuHostStats(statsCanvas),
  riding() {
    const parked = document.getElementById('btn')?.closest('canvas')
    return parked instanceof HTMLCanvasElement && parked.style.transform.startsWith('matrix3d')
  },
}
Object.assign(window, { canvasMoveProof: proof })

function Card() {
  return (
    <div style={{ width: W, height: H, boxSizing: 'border-box', padding: 20, background: '#e8e8f0', display: 'grid', alignContent: 'center' }}>
      <button id="btn" type="button" style={{ height: 56, fontSize: 17 }} onClick={(e) => { clicks.push(e.nativeEvent.isTrusted) }}>target</button>
    </div>
  )
}

function MoveApp() {
  const [inScene, setInScene] = useState(false)
  const [canvasId, setCanvasId] = useState<string>(MOVE_CANVASES[0])
  proof.lift = () => setInScene(true)
  proof.moveTo = (id) => { statsCanvas = id; setCanvasId(id) }
  proof.moveNow = (id) => {
    statsCanvas = id
    flushSync(() => setCanvasId(id))
    return proof.slotState()
  }
  useEffect(() => { proof.ready = true }, [])
  return (
    <div style={{ margin: '40px 0 0 60px', width: 480, height: 320, position: 'relative' }}>
      {MOVE_CANVASES.map((id) => (
        <div key={id} data-canvas={id} style={{ position: 'absolute', inset: 0 }}>
          <SurfaceCanvas id={id} lighting="none" softwareRendering="allow" style={{ position: 'absolute', inset: 0 }} />
        </div>
      ))}
      <div id="slot" style={{ position: 'absolute', left: 80, top: 60 }}>
        <Surface canvasId={canvasId} size={[W, H]} inScene={inScene} onPresentationChange={(p) => { proof.presentation = p }}>
          <Card />
        </Surface>
      </div>
    </div>
  )
}

const VIEWPORT_FOV = 40
// Neither 1 nor the page's device pixel ratio of 2, so a viewport that reports
// either instead of the renderer's ratio fails.
const VIEWPORT_SCENE_DPR = 1.5
const VIEWPORT_CANVASES = { gpu: 'viewport-gpu', three: 'viewport-three', ortho: 'viewport-ortho' } as const
const viewportReady = { gpu: false, three: false, ortho: false }
let sceneViewportFrames = 0

function ReadViewportEachFrame() {
  useCanvasFrame(() => {
    if (getSceneViewport(VIEWPORT_CANVASES.three)) sceneViewportFrames++
  })
  return null
}

function readViewports() {
  const read = (id: string, viewport: ReturnType<typeof getCanvasViewport>) => {
    const canvas = document.querySelector(`[data-canvas="${id}"] canvas`)
    if (!(canvas instanceof HTMLCanvasElement)) return null
    const { left, top, width, height } = canvas.getBoundingClientRect()
    // An orthographic camera's infinite distance would cross to the runner as null.
    const sent = viewport && { ...viewport, cameraZ: String(viewport.cameraZ) }
    return { viewport: sent, rect: { left, top, width, height }, backing: canvas.width / width }
  }
  return {
    gpu: read(VIEWPORT_CANVASES.gpu, getCanvasViewport(VIEWPORT_CANVASES.gpu)),
    three: read(VIEWPORT_CANVASES.three, getSceneViewport(VIEWPORT_CANVASES.three)),
    ortho: read(VIEWPORT_CANVASES.ortho, getSceneViewport(VIEWPORT_CANVASES.ortho)),
  }
}

function ViewportApp() {
  useEffect(() => {
    Object.assign(proof, { viewports: readViewports, viewportReady: () => Object.values(viewportReady).every(Boolean), sceneViewportFrames: () => sceneViewportFrames })
    proof.ready = true
  }, [])
  const box = { width: 360, height: 220, position: 'relative', marginBottom: 24 } as const
  return (
    <>
      <div id="spacer" style={{ height: 0 }} />
      <div id="shifted" style={{ margin: '40px 0 0 60px' }}>
        <div data-canvas={VIEWPORT_CANVASES.gpu} style={box}>
          <SurfaceCanvas id={VIEWPORT_CANVASES.gpu} fov={VIEWPORT_FOV} lighting="none" softwareRendering="allow" style={{ position: 'absolute', inset: 0 }}
            onReady={() => { viewportReady.gpu = true }} />
        </div>
        <div data-canvas={VIEWPORT_CANVASES.three} style={box}>
          <SceneCanvas id={VIEWPORT_CANVASES.three} lighting="none" softwareRendering="allow" camera={{ fov: VIEWPORT_FOV, position: [0, 0, 500] }}
            dpr={VIEWPORT_SCENE_DPR} style={{ position: 'absolute', inset: 0 }} onCreated={() => { viewportReady.three = true }}>
            <ReadViewportEachFrame />
          </SceneCanvas>
        </div>
        <div data-canvas={VIEWPORT_CANVASES.ortho} style={box}>
          <SceneCanvas id={VIEWPORT_CANVASES.ortho} lighting="none" softwareRendering="allow" orthographic camera={{ position: [0, 0, 500] }}
            dpr={VIEWPORT_SCENE_DPR} style={{ position: 'absolute', inset: 0 }} onCreated={() => { viewportReady.ortho = true }} />
        </div>
      </div>
    </>
  )
}

function App() {
  const [inScene, setInScene] = useState(false)
  const [mounted, setMounted] = useState(true)
  proof.lift = () => setInScene(true)
  proof.remove = () => setMounted(false)
  useEffect(() => { proof.ready = true }, [])
  return (
    <>
      <div id="spacer" style={{ height: 0 }} />
      <div style={{ margin: '40px 0 0 60px', width: 480, height: tall ? 3000 : 320, position: 'relative' }}>
        <SurfaceCanvas lighting="none" softwareRendering="allow" style={{ position: 'absolute', inset: 0 }}>
          <div id="slot" style={{ position: 'absolute', left: 80, top: 60 }}>
            {mounted && <Surface size={[W, H]} inScene={inScene} onPresentationChange={(p) => { proof.presentation = p }}>
              <Card />
            </Surface>}
          </div>
        </SurfaceCanvas>
      </div>
    </>
  )
}

const mount = document.getElementById('root')
if (!mount) throw new Error('Missing canvas-move root')
createRoot(mount).render(params.has('viewport') ? <ViewportApp /> : params.has('move') ? <MoveApp /> : <App />)
