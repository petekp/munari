// Idle canvas — a SurfaceCanvas with no frameloop prop draws no frame while
// nothing changes, and draws again for a DOM change, a layout shift that only
// moves the Surfaces, or a resize.
//
// Under R3F's "always", idle lab canvases spent 45–904 GPU ms per second on
// m2 (decisions.md #87). Under "demand" an idle canvas draws 0 frames; a
// capture, a resize or an author's invalidate() requests each one.
//
// ?frameloop=always is the negative control: the same page must draw in the
// idle window, or the frame count measures nothing.
//
// Each drawn frame also reads three's `renderer.info.frame`, which three's
// frame step sets. SurfaceCanvas runs that step from the Canvas's frames, so
// a drawn frame whose id did not advance is a frame three never stepped.
//
// The canvas mounts a Surface.Prewarm, as Genie and Logo do, inside a
// <Loading> boundary. A prewarm's stand-ins are never drawn, so they must not
// keep the boundary from loading. Counted as presenters waiting to be shown,
// they kept Genie's and Logo's pages behind their 4 s late notice (m2,
// 2026-12-15); the `prewarm-presenter` fault serves that again. The idle
// window starts once the prewarm is ready, since its builds ask for frames.
import { useEffect, useId, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { Loading, Surface, SurfaceCanvas, useCaptureSupport } from '@petepetrash/munari'
import '@petepetrash/munari/style.css'

const frameloop = new URLSearchParams(location.search).get('frameloop') === 'always' ? 'always' : undefined
const CARDS = 12

const counts = { frames: 0, unstepped: 0, width: 0, height: 0 }
let changeStamp: (text: string) => void = () => {}
let loaded = false
let prewarmed = false

function Prewarm() {
  const [standIn] = useState(() => new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial()))
  return (
    <Surface.Prewarm onReady={() => { prewarmed = true }}>
      <primitive object={standIn} />
    </Surface.Prewarm>
  )
}

function FrameCounter() {
  const size = useThree((state) => state.size)
  const gl = useThree((state) => state.gl)
  const lastFrameId = useRef<number | null>(null)
  useFrame(() => {
    const frameId = gl instanceof WebGPURenderer ? gl.info.frame : null
    if (frameId === null || frameId === lastFrameId.current) counts.unstepped++
    lastFrameId.current = frameId
    counts.frames++
    counts.width = size.width
    counts.height = size.height
  })
  return null
}

function App() {
  const canvasId = useId()
  const supported = useCaptureSupport()
  const [stamp, setStamp] = useState('at rest')
  useEffect(() => { changeStamp = setStamp }, [])
  return (
    <Loading onLoaded={() => { loaded = true }}>
      <main>
        {supported && (
          <SurfaceCanvas id={canvasId} camera={{ fov: 75 }} frameloop={frameloop} softwareRendering="allow" pointerMode="surfaces" style={{ position: 'absolute', inset: 0 }}>
            <FrameCounter />
            <Prewarm />
          </SurfaceCanvas>
        )}
        <div id="shift" style={{ height: 0 }} />
        <div className="cards">
          {Array.from({ length: CARDS }, (_, index) => (
            <Surface key={index} canvasId={canvasId} inScene={supported}>
              <div className="card">
                <strong>Card {index + 1}</strong>
                <div>{index === 0 ? stamp : 'at rest'}</div>
              </div>
            </Surface>
          ))}
        </div>
      </main>
    </Loading>
  )
}

// The page copies, not the copies the library parks for capture. A page copy
// is hidden while its Surface presents in the scene.
const pageCards = () => [...document.querySelectorAll('.card')].filter((card) => !card.closest('[data-munari-source-host]'))
const presented = () => pageCards().filter((card) => getComputedStyle(card).visibility === 'hidden').length

declare global {
  interface Window {
    __idleCanvas: {
      frameloop: string
      ready: () => boolean
      loaded: () => boolean
      prewarmed: () => boolean
      read: () => typeof counts
      change: (text: string) => void
      shift: () => void
    }
  }
}

window.__idleCanvas = {
  frameloop: frameloop ?? 'default',
  ready: () => presented() === CARDS,
  loaded: () => loaded,
  prewarmed: () => prewarmed,
  read: () => ({ ...counts }),
  change: (text) => changeStamp(text),
  shift: () => {
    const spacer = document.getElementById('shift')
    if (spacer) spacer.style.height = `${spacer.offsetHeight + 0.5}px`
  },
}

const root = document.getElementById('root')
if (!root) throw new Error('idle-zero canvas page: #root is missing')
createRoot(root).render(<App />)
