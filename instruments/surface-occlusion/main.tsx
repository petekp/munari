// Surface occlusion fixture — a bent card with a text area, and a post that can
// stand in front of the card, behind it or beside it.
//
// The camera is orthographic at one world unit a CSS pixel, and the bend moves
// vertices only toward the camera. So a point of the text area stays at its page
// place in every pose, and the runner clicks known pixels. The post is a plain
// mesh with no handlers, which is what blocked nothing until 0.6.0
// (decisions.md #78). It has 36,864 triangles, the count of the model that the
// costs in surfaceOcclusion.ts were measured on.
//
// `engine=snapdom` picks the snapDOM capture.
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  deformSurfaceGeometry, Surface, SurfaceCanvas, useSurfaceHandle, useSurfaceStatus,
  type SurfacePresentation,
} from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

if (new URLSearchParams(window.location.search).get('engine') === 'snapdom') enableSnapdomCapture({ always: true })

const VIEW = { width: 800, height: 600 }
const CARD = { left: 220, top: 180, width: 360, height: 240 }
const CARD_SEGMENTS = 16
const BOW_PX = 30
const POST = { radius: 40, height: 200, rings: 96, segments: 192, depth: 100 }

// The post's middle, from the card's middle. Beside the card's middle, the
// pointer's ray still crosses the post's bounding sphere, so a raycast walks
// every triangle and hits none.
const PLACES = {
  front: { x: 0, z: POST.depth },
  behind: { x: 0, z: -POST.depth },
  beside: { x: -70, z: POST.depth },
}
type Place = keyof typeof PLACES

const pose = { place: PLACES.beside, shift: 0 }
const meter = { calls: 0, ms: 0 }
let forgetEachFrame = false

interface Drawn {
  presentation: SurfacePresentation
  engine: string | null
  post: THREE.Mesh | null
  card: THREE.Mesh | null
  camera: THREE.Camera | null
  /** What the text area heard that the browser did not send. */
  readonly relayed: string[]
}
const drawn: Drawn = { presentation: 'page', engine: null, post: null, card: null, camera: null, relayed: [] }

const page = Object.assign(drawn, {
  middle: { x: CARD.left + CARD.width / 2, y: CARD.top + CARD.height / 2 },
  /** On the text area, clear of the post in every place. */
  clear: { x: CARD.left + CARD.width - 60, y: CARD.top + CARD.height / 2 },
  outside: { x: 60, y: 60 },
  put(name: Place) { pose.place = PLACES[name] },
  /** Moves the post and every vertex of the bend by a few pixels. */
  sway(px: number) { pose.shift = px },
  optOut(on: boolean) {
    const { post } = drawn
    if (!post) return
    if (on) post.raycast = () => {}
    else Reflect.deleteProperty(post, 'raycast')
  },
  /** Which meshes the drawn geometry puts under a page point, nearest first. */
  under({ x, y }: { x: number; y: number }) {
    const { camera, card, post } = drawn
    if (!camera || !card || !post) return []
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((x / VIEW.width) * 2 - 1, 1 - (y / VIEW.height) * 2), camera)
    const found = [card, post].map((mesh) => {
      const hits: THREE.Intersection[] = []
      plainRaycast.call(mesh, ray, hits)
      return { name: mesh === card ? 'card' : 'post', distance: Math.min(...hits.map((hit) => hit.distance)) }
    })
    return found.filter((hit) => Number.isFinite(hit.distance)).sort((a, b) => a.distance - b.distance).map((hit) => hit.name)
  },
  focused: () => document.activeElement instanceof HTMLTextAreaElement,
  hovered: () => document.querySelector('textarea[data-hover]') !== null,
  blur() { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() },
  /** Counts and times the post's own raycast. It stays three's, so its hits may be kept. */
  meter(on: boolean) {
    THREE.Mesh.prototype.raycast = on ? meteredRaycast : plainRaycast
  },
  readMeter() {
    const read = { ...meter }
    meter.calls = meter.ms = 0
    return read
  },
  forgetEachFrame(on: boolean) { forgetEachFrame = on },
})

const plainRaycast = THREE.Mesh.prototype.raycast
function meteredRaycast(this: THREE.Mesh, raycaster: THREE.Raycaster, hits: THREE.Intersection[]) {
  if (this !== page.post) return plainRaycast.call(this, raycaster, hits)
  const start = performance.now()
  plainRaycast.call(this, raycaster, hits)
  meter.ms += performance.now() - start
  meter.calls++
}

declare global {
  interface Window {
    __occlusion: typeof page
    /** Served by sourcePatches.mjs: drops every mesh's kept hits. */
    __occlusionForget?: () => void
  }
}
window.__occlusion = page

const postOutline = Array.from({ length: POST.rings + 1 }, (_, ring) =>
  new THREE.Vector2(POST.radius, (ring / POST.rings - 0.5) * POST.height))

function Bend() {
  const card = useRef<THREE.Mesh>(null)
  const post = useRef<THREE.Mesh>(null)
  useFrame(({ camera }) => {
    if (forgetEachFrame) window.__occlusionForget?.()
    page.card = card.current
    page.post = post.current
    page.camera = camera
    post.current?.position.set(pose.place.x + pose.shift, 0, pose.place.z)
    if (card.current) {
      deformSurfaceGeometry(card.current.geometry, [CARD.width, CARD.height], (x, y) => (
        { x, y, z: (BOW_PX + pose.shift) * Math.sin((Math.PI * x) / CARD.width) }
      ))
    }
  })
  return (
    <group position={[CARD.left + (CARD.width - VIEW.width) / 2, (VIEW.height - CARD.height) / 2 - CARD.top, 0]}>
      <Surface.Mesh ref={card} placement="manual" frustumCulled={false}
        geometry={<planeGeometry args={[CARD.width, CARD.height, CARD_SEGMENTS, CARD_SEGMENTS]} />} />
      <mesh ref={post}>
        <latheGeometry args={[postOutline, POST.segments]} />
        <meshBasicMaterial color="#66aa88" />
      </mesh>
    </group>
  )
}

function App() {
  const surface = useSurfaceHandle('surface-occlusion')
  const { engine } = useSurfaceStatus(surface)
  const [inScene, setInScene] = useState(false)
  useEffect(() => { page.engine = engine }, [engine])
  useEffect(() => {
    setInScene(true)
    const hear = (event: Event) => {
      if (!event.isTrusted && event.target instanceof HTMLTextAreaElement) page.relayed.push(event.type)
    }
    const types = ['pointerover', 'pointermove', 'pointerdown']
    for (const type of types) window.addEventListener(type, hear, true)
    return () => { for (const type of types) window.removeEventListener(type, hear, true) }
  }, [])
  return (
    <>
      <div style={{ position: 'absolute', ...CARD }}>
        <Surface.Root surface={surface} inScene={inScene} onPresentationChange={(presentation) => { page.presentation = presentation }}>
          <Surface.HTML>
            <div style={{ width: CARD.width, height: CARD.height, background: '#e8e8f0' }}>
              <textarea aria-label="Note" defaultValue="A note" style={{ display: 'block', boxSizing: 'border-box', width: '100%', height: '100%' }} />
            </div>
          </Surface.HTML>
          <Surface.Scene><Bend /></Surface.Scene>
        </Surface.Root>
      </div>
      <SurfaceCanvas
        pointerMode="surfaces"
        softwareRendering="allow"
        frameloop="always"
        orthographic
        camera={{ position: [0, 0, 500], near: 0.1, far: 1000 }}
        gl={{ alpha: true }}
        style={{ position: 'fixed', inset: 0 }}
        onCreated={(state) => state.gl.setClearAlpha(0)}
      />
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')
createRoot(root).render(<App />)
