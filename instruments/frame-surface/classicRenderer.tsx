// Classic renderer stage — FrameSurface in a plain React Three Fiber canvas,
// whose renderer is three's classic WebGLRenderer.
//
// The law: on this renderer too, a receipt names only an upload by the
// renderer that draws the mesh. Outside a SurfaceCanvas FrameSurface has no
// pipeline compiler and draws at once (surfaceCompiled.ts), so a plain
// <Canvas> is a supported host. Classic `initTexture` binds the texture on
// unit 0 and then unbinds it, so the stage also checks the pixels of each
// draw after one.
//
// Ownership: this page publishes three frames, has a second classic renderer
// upload the texture after the second, and reports receipts, pixels and that
// upload count; run.mjs judges them.

import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Canvas, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { FrameSurface, createCanvasFrameSource, useFrameTexture } from '@petepetrash/munari/advanced'

type RGB = readonly [number, number, number]
const GREEN: RGB = [0, 255, 0]
const BLUE: RGB = [0, 0, 255]
const RED: RGB = [255, 0, 0]

const canvas = document.createElement('canvas')
canvas.width = canvas.height = 16
const context = canvas.getContext('2d', { alpha: false })
if (!context) throw new Error('classic renderer stage: no 2D context for the source canvas')
const paint = ([r, g, b]: RGB) => {
  context.fillStyle = `rgb(${r} ${g} ${b})`
  context.fillRect(0, 0, 16, 16)
}
paint(GREEN)
// No declared origin, so every publish runs FrameSurface's origin check on
// the classic renderer's own WebGL 2 context (decisions.md #70).
const source = createCanvasFrameSource(canvas, { premultiplyAlpha: false })
source.publish()

const readback = document.createElement('canvas')
readback.width = readback.height = 64
const readbackContext = readback.getContext('2d', { willReadFrequently: true })
if (!readbackContext) throw new Error('classic renderer stage: no readback context')
const centerPixel = (gl: THREE.WebGLRenderer): number[] => {
  readbackContext.clearRect(0, 0, 64, 64)
  readbackContext.drawImage(gl.domElement, 0, 0, 64, 64)
  return Array.from(readbackContext.getImageData(32, 32, 1, 1).data.slice(0, 3))
}
const errorFrom = (pixel: readonly number[], expected: RGB) =>
  Math.max(...expected.map((channel, index) => Math.abs(channel - (pixel[index] ?? -999))))

interface StageResult {
  classic: boolean
  receipts: number[]
  otherRendererUploads: number
  rgbErrors: number[]
  complete: boolean
  error: string | null
}
const result: StageResult = { classic: false, receipts: [], otherRendererUploads: 0, rgbErrors: [], complete: false, error: null }

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

async function drawn(gl: THREE.WebGLRenderer, invalidate: () => void): Promise<void> {
  const before = gl.info.render.frame
  invalidate()
  for (let frame = 0; frame < 120; frame += 1) {
    await nextFrame()
    if (gl.info.render.frame > before) return
  }
  throw new Error('classic renderer stage: no draw within 120 animation frames')
}

async function receiptFor(generation: number, gl: THREE.WebGLRenderer, invalidate: () => void): Promise<void> {
  for (let draw = 0; draw < 30; draw += 1) {
    if (result.receipts.includes(generation)) return
    await drawn(gl, invalidate)
  }
  throw new Error(`classic renderer stage: no receipt for generation ${generation}`)
}

function uploadInAnotherRenderer(texture: THREE.Texture): void {
  const other = new THREE.WebGLRenderer({ canvas: document.createElement('canvas') })
  const previous = texture.onUpdate
  texture.onUpdate = (updated: THREE.Texture) => {
    result.otherRendererUploads += 1
    previous?.call(texture, updated)
  }
  try {
    other.initTexture(texture)
  } finally {
    texture.onUpdate = previous
    other.dispose()
  }
}

function Stage({ onTexture }: { onTexture: (texture: THREE.Texture) => void }) {
  const texture = useFrameTexture()
  useEffect(() => {
    if (texture) onTexture(texture)
  }, [texture, onTexture])
  return null
}

function Driver({ texture }: { texture: THREE.Texture | null }) {
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    if (!texture) return
    result.classic = gl instanceof THREE.WebGLRenderer
    const run = async () => {
      await receiptFor(1, gl, invalidate)
      result.rgbErrors.push(errorFrom(centerPixel(gl), GREEN))
      paint(BLUE)
      source.publish()
      await receiptFor(2, gl, invalidate)
      result.rgbErrors.push(errorFrom(centerPixel(gl), BLUE))
      uploadInAnotherRenderer(texture)
      for (let draw = 0; draw < 2; draw += 1) {
        await drawn(gl, invalidate)
        result.rgbErrors.push(errorFrom(centerPixel(gl), BLUE))
      }
      paint(RED)
      source.publish()
      await receiptFor(3, gl, invalidate)
      result.rgbErrors.push(errorFrom(centerPixel(gl), RED))
      await drawn(gl, invalidate)
      result.rgbErrors.push(errorFrom(centerPixel(gl), RED))
    }
    run().then(
      () => { result.complete = true },
      (cause: unknown) => { result.error = cause instanceof Error ? cause.message : String(cause) },
    )
  }, [texture, gl, invalidate])
  return null
}

function App() {
  const [texture, setTexture] = useState<THREE.Texture | null>(null)
  return (
    <Canvas frameloop="demand" orthographic camera={{ position: [0, 0, 5], zoom: 64 }} gl={{ preserveDrawingBuffer: true, antialias: false }}>
      <FrameSurface frame={source} onFrameDrawn={(receipt) => result.receipts.push(receipt.frame.generation)}>
        <planeGeometry args={[4, 4]} />
        <Stage onTexture={setTexture} />
      </FrameSurface>
      <Driver texture={texture} />
    </Canvas>
  )
}

declare global {
  interface Window {
    __classicRenderer: { result(): StageResult }
  }
}
window.__classicRenderer = { result: () => result }

const root = document.getElementById('root')
if (!root) throw new Error('classic renderer stage: no #root')
createRoot(root).render(<App />)
