import { readSurfaceFrameState } from '@petepetrash/munari/advanced'
// The page half of the native-pointer gate: one retained Surface whose
// presenter switches between `relay` and `auto` routes (decisions.md #39), so a real
// browser click fired while the rig rides tells us whether the browser
// itself delivered it to the parked content. The discriminator is
// `isTrusted`: the relay's synthetic dispatch can never set it, so a click
// record with `trusted: true` on the retained content proves native delivery.
//
// The run.mjs side drives real (trusted) input; nothing here dispatches
// events. This page only records clicks and button presses and answers
// questions about the parked canvas the rig dresses.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Surface,
  SurfaceCanvas,
  useSurfaceHandle,
  useSurfaceStatus,
  type SurfaceDestination,
  type SurfaceHandle,
} from '@petepetrash/munari'
import { detectHtmlInCanvas, type PointerRouteRequest } from '@munari/core'
import * as THREE from 'three'

const W = 320
const H = 200

// `scroll` stands the Surface in a tall page scrolled by that many px, at
// the same place on screen as the unscrolled case.
const scroll = Number(new URLSearchParams(window.location.search).get('scroll') ?? '0')

interface ClickRecord {
  presentationAtClick: string
  id: string
  trusted: boolean
  t: number
}

const clicks: ClickRecord[] = []
const presses: Array<{ id: string; trusted: boolean }> = []

/** The retained source owns its canvas even when it is docked inside the page tree. */
function parkedCanvas(): HTMLCanvasElement | null {
  return document.querySelector('[data-api-live]')?.closest('canvas') ?? null
}
let rendering: import('@react-three/fiber').RootState | null = null
let displayed: import('three').Mesh | null = null
let occluder: import('three').Mesh | null = null
// The covering box stands at this fraction of the camera-to-Surface distance:
// clearly nearer than the Surface, and still small on screen.
const OCCLUDER_DEPTH = 0.9
// Its screen size in CSS pixels, well inside the 280 × 56 button.
const OCCLUDER_PX = [60, 30] as const

type PointerObservation = Pick<ReturnType<typeof useSurfaceStatus>, 'presentation' | 'isTransitioning' | 'sceneReady'>
function initialState(): PointerObservation { return {presentation:null,isTransitioning:false,sceneReady:false} }
const probe = {
  capable: detectHtmlInCanvas().drawElementImage,
  ready: false,
  clicks,
  presses,
  state: initialState(),
  setRenderIn: (_: SurfaceDestination) => {},
  setRoute: (_: PointerRouteRequest) => {},
  setTilt: (_: boolean) => {},
  setPointerMode: (_: 'scene' | 'surfaces') => {},
  /** Stand an opaque box in front of the Surface at viewport point (x, y), or remove it with null. */
  coverAt(point: { x: number; y: number } | null) {
    if (!occluder || !displayed || !rendering) throw new Error(`coverAt: occluder ${Boolean(occluder)}, displayed ${Boolean(displayed)}, rendering ${Boolean(rendering)}`)
    occluder.visible = point !== null
    if (!point) return true
    const canvas = rendering.gl.domElement.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((point.x - canvas.left) / canvas.width) * 2 - 1, -((point.y - canvas.top) / canvas.height) * 2 + 1), rendering.camera)
    const hits: THREE.Intersection[] = []
    THREE.Mesh.prototype.raycast.call(displayed, ray, hits)
    const surfaceHit = hits[0]
    if (!surfaceHit) throw new Error(`coverAt: (${point.x}, ${point.y}) is not on the Surface`)
    const depth = surfaceHit.distance * OCCLUDER_DEPTH
    occluder.position.copy(ray.ray.at(depth, new THREE.Vector3()))
    // SAFETY: the canvas camera is the fixture's own perspective camera (camera prop below).
    const camera = rendering.camera as THREE.PerspectiveCamera
    const worldPerPixel = (2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / canvas.height
    occluder.scale.set(OCCLUDER_PX[0] * worldPerPixel, OCCLUDER_PX[1] * worldPerPixel, OCCLUDER_PX[1] * worldPerPixel)
    occluder.updateMatrixWorld()
    return true
  },
  rig() {
    const c = parkedCanvas()
    if (!c) return null
    // SAFETY: the parked canvas holds the pad frame, and the frame holds the
    // drawn root element, an HTMLElement (parking.ts parkFrame).
    const frame = c.firstElementChild as HTMLElement | null, root = frame?.firstElementChild as HTMLElement | null
    return {
      transform: c.style.transform,
      transformOrigin: c.style.transformOrigin,
      pad: [frame?.style.paddingLeft ?? '', frame?.style.paddingTop ?? ''],
      visibility: c.style.visibility,
      zIndex: c.style.zIndex,
      rootVisibility: root?.style.visibility ?? null,
    }
  },
  riding() {
    const r = probe.rig()
    return r !== null && r.transform.startsWith('matrix3d') && r.visibility === 'hidden'
  },
  rectOf(id: string) {
    const el = document.getElementById(id)
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (probe.state.presentation !== 'scene' || probe.riding() || !displayed || !rendering) return { x:r.left+r.width/2, y:r.top+r.height/2, w:r.width, h:r.height }
    const source = parkedCanvas()?.firstElementChild?.firstElementChild?.getBoundingClientRect()
    if (!source) return null
    const point = displayed.position.clone().set((r.left+r.width/2-source.left)/source.width-0.5,0.5-(r.top+r.height/2-source.top)/source.height,0)
    displayed.updateWorldMatrix(true,false);displayed.localToWorld(point).project(rendering.camera)
    const canvas=rendering.gl.domElement.getBoundingClientRect()
    return {x:canvas.left+(point.x+1)*canvas.width/2,y:canvas.top+(1-point.y)*canvas.height/2,w:r.width,h:r.height}
  },
  hoverOf(id: string) {
    const el = document.getElementById(id)
    if (!el) return null
    return { realHover: el.matches(':hover'), dataHover: el.hasAttribute('data-hover') }
  },
  activeId: () => document.activeElement?.id ?? null,
  valueOf(id: string) {
    const el = document.getElementById(id)
    return el instanceof HTMLInputElement ? el.value : null
  },
  hitAt(x: number, y: number) {
    const element = document.elementFromPoint(x, y)
    return element?.id || element?.tagName || null
  },
}

declare global {
  interface Window {
    __nativePointer: typeof probe
  }
}
window.__nativePointer = probe

function Card({ value, onChange, surface }: { value: string; onChange: (value: string) => void; surface:SurfaceHandle }) {
  const record = (id: string) => (e: React.MouseEvent) => {
    probe.clicks.push({ presentationAtClick:readSurfaceFrameState(surface).presentation ?? 'waiting', id, trusted: e.nativeEvent.isTrusted, t: performance.now() })
  }
  return (
    <div
      style={{
        width: W,
        height: H,
        boxSizing: 'border-box',
        padding: 20,
        background: '#e8e8f0',
        display: 'grid',
        alignContent: 'center',
        gap: 14,
      }}
    >
      {/* The :hover rule travels with the content so a real browser hover
          self-paints into the capture (matrix3d-hit.md: paints 2→4). */}
      <style>{`button#btn:hover { background: #2da44e; color: #fff; }`}</style>
      <button
        id="btn"
        style={{ height: 56, fontSize: 17, cursor: 'pointer' }}
        onClick={record('btn')}
        onPointerDown={(e) => presses.push({ id: 'btn', trusted: e.nativeEvent.isTrusted })}
      >
        target
      </button>
      <input
        id="field"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="type here"
        style={{ height: 36, fontSize: 15, padding: '0 10px' }}
        onClick={record('field')}
      />
    </div>
  )
}

function App() {
  const surface = useSurfaceHandle('native-pointer')
  const [view, setRenderIn] = useState<SurfaceDestination>('page')
  const [route, setRoute] = useState<PointerRouteRequest>('relay')
  const [tilt, setTilt] = useState(false)
  const [pointerMode, setPointerMode] = useState<'scene' | 'surfaces'>('surfaces')
  const [value, setValue] = useState('')
  const st = useSurfaceStatus(surface)
  probe.setRenderIn = setRenderIn
  probe.setRoute = setRoute
  probe.setTilt = setTilt
  probe.setPointerMode = setPointerMode
  probe.state = { presentation: st.presentation, isTransitioning: st.isTransitioning, sceneReady: st.sceneReady }
  useEffect(() => {
    window.scrollTo(0, scroll)
    probe.ready = true
  }, [])

  const content = <Card surface={surface} value={value} onChange={setValue} />
  return (
    <>
      {scroll > 0 && <div style={{ height: 2400 }} />}
      <div
        style={{
          position: scroll > 0 ? 'absolute' : 'fixed',
          left: `calc(50% - ${W / 2}px)`,
          top: `calc(50% - ${H / 2}px + ${scroll}px)`,
          width: W,
          height: H,
        }}
      >
        <Surface.Root
          surface={surface}
          inScene={view === 'scene'}
        >
          <Surface.HTML pageClassName="page-slot" size={[W,H]}>{content}</Surface.HTML>
        </Surface.Root>
      </div>
      <SurfaceCanvas
        pointerMode={pointerMode}
        softwareRendering="allow"
        style={{ position: 'fixed', inset: 0 }}
        gl={{ alpha: true }}
        // 'always', not 'demand': the route steps inside useFrame, and this
        // gate flips route and pose from outside React's own invalidations.
        frameloop="always"
        dpr={1}
        camera={{ fov: 42, position: [0, 0, 1000] }}
        onCreated={(state) => { rendering=state;state.gl.setClearAlpha(0) }}
      >
        <Surface.Mesh ref={mesh=>{displayed=mesh}}
          surface={surface}
          pointerRoute={route}
          placement={tilt ? 'manual' : 'match-dom'}
          // ~30°/12°, the matrix3d-hit spike's measured pose. Manual
          // placement, because match-dom drives the quaternion per frame.
          rotation={tilt ? [-0.21, 0.52, 0] : [0, 0, 0]}
          position={[0, 0, 0]}
        />
        <mesh ref={mesh => { occluder = mesh }} visible={false}>
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color="#d03a2f" />
        </mesh>
      </SurfaceCanvas>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
