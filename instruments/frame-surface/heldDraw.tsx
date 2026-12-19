// Held draw — the frame-surface gate's check that a draw the canvas holds
// back issues no receipt.
//
// The law: while a changed material builds, SurfaceCanvas draws the mesh with
// a clone of its last built material (decisions.md #81), and that clone still
// samples the texture it was built with. So FrameSurface uploads nothing and
// issues no frame or presentation receipt on such a draw (decisions.md #24):
// after a source replacement the clone shows the old source while the runtime
// holds the new one.
//
// The fault, 2026-12-17: a runtime that skipped only the stand-in's upload
// still labelled and receipted its draw. No gate case covered a held draw
// until this one; with the stand-in check removed from both draw hooks
// (FRAME_SURFACE_FAULT=held-draw-receipts) it fails on a receipt for the new
// source in a frame that shows the old one.
//
// Ownership: this page replaces the source, changes the material's side and
// sets a presentation requirement in one commit, then samples every frame and
// records each receipt with the frame that issued it. run.mjs judges them.

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync, useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { Loading, SurfaceCanvas } from '@petepetrash/munari'
import { FrameSurface, createCanvasFrameSource, type FrameDrawReceipt, type PresentationReceipt } from '@petepetrash/munari/advanced'

const requestedBackend = new URLSearchParams(location.search).get('backend') ?? 'webgpu'
// Frames still drawn once the new source shows, so a late receipt is seen.
const FRAMES_AFTER_NEW = 5
// The side change held one draw on WebGPU and on WebGL 2 (m2, Chrome 159,
// 2026-12-19); reaching this many fails the case.
const MAX_ARMED_FRAMES = 300

const makeSource = (color: string) => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 16
  const context = canvas.getContext('2d')
  if (!context) throw new Error('held draw: no 2D context for a source canvas')
  context.fillStyle = color
  context.fillRect(0, 0, 16, 16)
  const source = createCanvasFrameSource(canvas, { premultiplyAlpha: false, origin: 'same' })
  source.publish()
  return source
}
const first = makeSource('#00ff00')
const second = makeSource('#0000ff')

const readback = document.createElement('canvas')
readback.width = readback.height = 256
const readbackContext = readback.getContext('2d')
if (!readbackContext) throw new Error('held draw: no readback context')
const pixel = (renderer: WebGPURenderer) => {
  readbackContext.clearRect(0, 0, 256, 256)
  readbackContext.drawImage(renderer.domElement, 0, 0)
  return Array.from(readbackContext.getImageData(128, 128, 1, 1).data)
}

const samples: { frame: number; pixel: number[] }[] = []
const frameReceipts: { frame: number; sourceId: number; generation: number }[] = []
const presentations: { frame: number; receipt: PresentationReceipt }[] = []
let backend = 'unknown'
let armedFrames = 0
let framesShowingNew = 0
// The canvas drew with nothing held back, so the first source's look is built (decisions.md #81, #82).
let loaded = false
let complete = false

const isNew = ([red = 255, green = 255, blue = 0]: readonly number[]) => red <= 1 && green <= 1 && blue >= 254

function Scene() {
  const [source, setSource] = useState(first)
  const [side, setSide] = useState<THREE.Side>(THREE.FrontSide)
  const [armed, setArmed] = useState(false)
  useFrame(({ gl, scene, camera }) => {
    if (!(gl instanceof WebGPURenderer)) throw new Error('SurfaceCanvas did not supply WebGPURenderer')
    if ('isWebGPUBackend' in gl.backend && gl.backend.isWebGPUBackend === true) backend = 'webgpu'
    else if ('isWebGLBackend' in gl.backend && gl.backend.isWebGLBackend === true) backend = 'webgl2'
    if (complete) return
    if (!armed) {
      gl.render(scene, camera)
      if (loaded) setArmed(true)
      return
    }
    armedFrames++
    if (armedFrames === 1) flushSync(() => {
      setSource(second)
      setSide(THREE.DoubleSide)
    })
    gl.render(scene, camera)
    const drawn = pixel(gl)
    samples.push({ frame: armedFrames, pixel: drawn })
    if (isNew(drawn)) framesShowingNew++
    complete = framesShowingNew > FRAMES_AFTER_NEW || armedFrames >= MAX_ARMED_FRAMES
  }, 1)
  const requirement = armed && source === second ? { frame: second.currentFrame(), transferId: 1, presentationRevision: 1 } : undefined
  return (
    <FrameSurface
      name="held-draw-source"
      frame={source}
      side={side}
      presentation={requirement}
      raycast={() => {}}
      onFrameDrawn={(receipt: FrameDrawReceipt) => frameReceipts.push({ frame: armedFrames, sourceId: receipt.frame.sourceId, generation: receipt.frame.generation })}
      onPresented={(receipt) => presentations.push({ frame: armedFrames, receipt })}
    >
      <planeGeometry args={[2, 2]} />
    </FrameSurface>
  )
}

declare global {
  interface Window {
    __heldDraw: { result(): ReturnType<typeof result> }
  }
}
const result = () => ({
  requestedBackend,
  backend,
  oldSource: first.currentFrame(),
  newSource: second.currentFrame(),
  samples,
  frameReceipts,
  presentations,
  complete,
})
window.__heldDraw = { result }
const root = document.getElementById('root')
if (!root) throw new Error('held draw: the page has no #root')
createRoot(root).render(<Loading onLoaded={() => { loaded = true }}><SurfaceCanvas id="held-draw" frameloop="always" softwareRendering="allow" dpr={1} camera={{ position: [0, 0, 3] }} gl={{ alpha: true, antialias: false, forceWebGL: requestedBackend === 'webgl2' }}><Scene /></SurfaceCanvas></Loading>)
