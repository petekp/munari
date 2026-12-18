// Other-renderer upload — the frame-surface gate's check that a second
// renderer's upload of a texture version the gate canvas already receipted
// issues no second receipt.
//
// The law: a FrameSurface labels each texture version once. Three 0.186's
// material nodes share one `map` reference across every renderer on a page,
// so a pipeline another canvas builds can bind and upload the gate's texture,
// and Three runs `onUpdate` for that upload too. Kept, an upload like that
// after B8 armed a second B8 receipt (CI run 50081793262, 2026-12-17,
// "extra receipt source 1 generation 8"). A new renderer has never held the
// texture, so its upload here is certain.
//
// Ownership: this module makes and counts the upload; main.tsx runs it after
// B8 and folds the count into the gate's verdict.

import { useLayoutEffect } from 'react'
import type * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { useFrameTexture } from '@petepetrash/munari/advanced'
import type { GateBackend } from './frameSurfaceHelpers'

let gateTexture: THREE.Texture | null = null
let uploads = 0

/** Uploads of the gate texture's receipted version by the second renderer. */
export function otherRendererUploads(): number {
  return uploads
}

export async function uploadInAnotherRenderer(backend: GateBackend): Promise<void> {
  const texture = gateTexture
  if (!texture) throw new Error('the other-renderer upload has no gate texture')
  const renderer = new WebGPURenderer({ antialias: false, forceWebGL: backend === 'webgl2' })
  await renderer.init()
  const runtimeUpload = texture.onUpdate
  texture.onUpdate = (updated: THREE.Texture) => {
    uploads += 1
    runtimeUpload?.call(texture, updated)
  }
  try {
    renderer.initTexture(texture)
  } finally {
    texture.onUpdate = runtimeUpload
  }
}

/** Mounted inside the gate's FrameSurface to hand its texture to the upload. */
export function GateTexture() {
  const texture = useFrameTexture()
  useLayoutEffect(() => {
    gateTexture = texture
  }, [texture])
  return null
}
