// Other-renderer upload — the frame-surface gate's check that another
// renderer's upload of the gate texture issues no receipt.
//
// The law: a FrameSurface receipt names an upload by the renderer that draws
// the mesh, never one by another renderer. Three 0.186's material nodes share
// one `map` reference across every renderer on a page, so a pipeline another
// canvas builds can bind and upload the gate's texture, and Three runs
// `onUpdate` for that upload too. Labelled at `onUpdate`, an upload like that
// after B8 armed a second B8 receipt (CI run 50081793262, 2026-12-17,
// "extra receipt source 1 generation 8"). A new renderer has never held
// the texture, so its upload here is certain.
//
// Ownership: this module makes and counts the upload, drives the two draws
// after it, and times the gate renderer's check of a version it holds;
// main.tsx starts it after B8 and folds the count and the draws' color
// errors into the gate's verdict.

import { useLayoutEffect } from 'react'
import type * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { useFrameTexture } from '@petepetrash/munari/advanced'
import { backendOf, SECOND_8, type GateBackend, type RGB } from './frameSurfaceHelpers'
import { maxError, whenRendered } from './renderSamples'

let gateTexture: THREE.Texture | null = null
let uploads = 0
let heldUploadNs: number | null = null
const afterUploadErrors: number[] = []

/** Uploads of the gate texture's receipted version by the other renderer. */
export function otherRendererUploads(): number {
  return uploads
}

async function uploadOnce(texture: THREE.Texture, backend: GateBackend): Promise<void> {
  const other = new WebGPURenderer({ antialias: false, forceWebGL: backend === 'webgl2' })
  try {
    await other.init()
    const started = backendOf(other)
    if (started !== backend) throw new Error(`the other renderer started ${started ?? 'no backend'}, not ${backend}`)
    const previous = texture.onUpdate
    texture.onUpdate = (updated: THREE.Texture) => {
      uploads += 1
      previous?.call(texture, updated)
    }
    try {
      other.initTexture(texture)
    } finally {
      texture.onUpdate = previous
    }
  } finally {
    await other.dispose()
  }
}

/** Each later draw's largest channel error against B8; the gate's color
 *  checks fold these in, so its controls still fail on color, not a throw. */
export function otherRendererDrawErrors(): readonly number[] {
  return afterUploadErrors
}

/** Nanoseconds per `initTexture` on the gate renderer for a version it
 *  holds: more than FrameSurface's upload adds to any draw that uploads
 *  nothing, which checks a label and returns before this call. */
export function heldUploadCheckNs(): number | null {
  return heldUploadNs
}

// performance.now() is coarsened to 100 µs without cross-origin isolation,
// so the timed loop runs until it spans at least 200 of those steps.
const TIMED_SPAN_MS = 20

function timeHeldUpload(gate: WebGPURenderer, texture: THREE.Texture): void {
  for (let call = 0; call < 1000; call += 1) gate.initTexture(texture)
  let calls = 0
  const start = performance.now()
  let elapsed = 0
  while (elapsed < TIMED_SPAN_MS) {
    for (let call = 0; call < 1000; call += 1) gate.initTexture(texture)
    calls += 1000
    elapsed = performance.now() - start
  }
  heldUploadNs = (elapsed * 1e6) / calls
}

function drawAgain(gate: WebGPURenderer, invalidate: () => void): Promise<void> {
  return new Promise((resolve) => {
    whenRendered(gate, (sampled: RGB[]) => {
      afterUploadErrors.push(maxError(sampled, SECOND_8))
      resolve()
    })
    invalidate()
  })
}

/** After B8: another renderer uploads the gate texture, and the gate canvas draws B8 twice more. */
export async function uploadInAnotherRenderer(backend: GateBackend, gate: WebGPURenderer, invalidate: () => void): Promise<void> {
  const texture = gateTexture
  if (!texture) throw new Error('the other-renderer upload has no gate texture')
  await uploadOnce(texture, backend)
  await drawAgain(gate, invalidate)
  await drawAgain(gate, invalidate)
  timeHeldUpload(gate, texture)
}

/** Mounted inside the gate's FrameSurface to hand its texture to the upload. */
export function GateTexture() {
  const texture = useFrameTexture()
  useLayoutEffect(() => {
    gateTexture = texture
    return () => {
      if (gateTexture === texture) gateTexture = null
    }
  }, [texture])
  return null
}
