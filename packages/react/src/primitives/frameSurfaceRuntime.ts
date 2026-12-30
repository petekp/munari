// FrameSurface runtime — one caller-owned canvas's texture, and the receipts
// for what that texture holds.
//
// The law: a receipt names only pixels the drawing renderer uploaded and still
// holds. FrameSurface uploads the texture on that renderer just before each
// draw, and the runtime labels each texture version once per renderer. Every
// release of the texture's storage, for a resize or for the blank stand-in of
// a tainted canvas, drops that label until the next upload. The fault,
// 2026-12-17: kept, a tainted publish let a transfer for the last clean
// generation present the blank stand-in (gate:frame-surface, tainted stage,
// both backends), and a resize past the texture limit let one present storage
// that never uploaded (FrameSurface.test.ts).
//
// Three's `texture.onUpdate` cannot label: it runs for an upload by any
// renderer, and three 0.186's material nodes share one `map` reference across
// every renderer on the page, so a pipeline another canvas builds can bind and
// upload this texture. The fault, 2026-12-17: labelled at `onUpdate`, another
// canvas's upload after this canvas's receipt armed a second receipt for the
// same frame (gate:frame-surface, CI run 50081793262, "extra receipt source 1
// generation 8").
//
// Ownership: this module owns the texture, its uploads and the receipts;
// FrameSurface.tsx owns the mesh, the draw hooks and the runtime's lifecycle;
// the kernel judges receipts (presentationReceiptSatisfies).

import * as THREE from 'three'
import {
  presentationReceiptSatisfies,
  TEXTURE_ANISOTROPY,
  uploadNeedsRealloc,
  type FrameId,
  type FrameSource,
  type PresentationReceipt,
  type PresentationRequirement,
  type PresentationRoute,
} from '@munari/core'
import { blankCanvas, canvasIsOriginClean, type OriginCheck } from './canvasOrigin'
import { isDevelopmentRuntime } from '../lib/developmentRuntime'

export interface FrameDrawReceipt {
  readonly surfaceEpoch: number
  readonly frame: FrameId
}

/** The renderer about to draw the texture; both of three's renderers upload with this. */
export type TextureUploader = { initTexture(texture: THREE.Texture): void }

export interface FrameSurfaceRuntime {
  readonly source: FrameSource
  readonly surfaceEpoch: number
  readonly texture: THREE.CanvasTexture
  /** Uploads the current version on `renderer`, which draws next, and labels it once. */
  upload(renderer: TextureUploader): void
  takeDrawReceipt(): FrameDrawReceipt | null
  beginPresentationPass(
    requirement: PresentationRequirement | undefined,
    route: PresentationRoute,
    warn?: (message: string) => void,
  ): void
  takePresentationReceipt(warn?: (message: string) => void): PresentationReceipt | null
  /** True the first time a receipt is delivered; a deferred one may never be. */
  deliverPresentation(receipt: PresentationReceipt): boolean
  rejectedPresentationDraws(transferId: number): number
  dispose(): void
}

/** Internal runtime split out so the upload/draw ordering can be tested without a renderer mock. */
export function createFrameSurfaceRuntime(
  source: FrameSource,
  surfaceEpoch: number,
  mirrorU: boolean,
  invalidate: () => void,
  /** The renderer's largest texture side, when it rejects larger uploads. */
  textureLimit: number | null = null,
  /** The renderer's origin check (canvasOrigin.ts rendererOriginCheck). */
  isOriginClean: OriginCheck = canvasIsOriginClean,
): FrameSurfaceRuntime {
  let active = true
  let pendingFrame: FrameId | null = null
  // The texture version each renderer took through `upload`.
  let labelled = new WeakMap<TextureUploader, number>()
  let lastUploadedFrame: FrameId | null = null
  let pendingPresentation: PresentationRequirement | null = null
  const presented = new Set<string>()
  const rejected = new Map<number, number>()
  const warned = new Set<number>()
  let allocation = {
    width: source.canvas.width,
    height: source.canvas.height,
  }
  let reportedOversize = false
  const oversized = () => {
    if (textureLimit === null) return false
    const { width, height } = source.canvas
    if (width <= textureLimit && height <= textureLimit) return false
    if (!reportedOversize && isDevelopmentRuntime()) {
      console.error(
        `munari: FrameSurface source is ${width}x${height}, over this renderer's ${textureLimit}px texture limit; ` +
          'it will not upload or issue receipts until it fits',
      )
    }
    reportedOversize = true
    return true
  }

  // A tainted canvas cannot be uploaded (canvasOrigin.ts). Unless the source
  // is declared 'same' origin, the check runs at creation and at every
  // publish, because any draw can taint the canvas, and only a resize clears
  // it (decisions.md #70).
  const checksOrigin = source.origin !== 'same'
  let tainted = checksOrigin && !isOriginClean(source.canvas)
  let reportedTaint = false
  const reportTaint = () => {
    if (!reportedTaint && isDevelopmentRuntime()) {
      console.error(
        'munari: FrameSurface source canvas holds cross-origin pixels and cannot be uploaded; ' +
          'it issues no receipts until it is resized and redrawn with same-origin or CORS content',
      )
    }
    reportedTaint = true
  }
  if (tainted) reportTaint()

  const texture = new THREE.CanvasTexture(tainted ? blankCanvas() : source.canvas)
  // These values must be final before the texture reaches context, material,
  // or renderer. A later passive write can lose the first upload race.
  texture.colorSpace = THREE.SRGBColorSpace
  texture.premultiplyAlpha = source.format.premultiplyAlpha
  // A frame canvas has fixed pixel supply while its geometry can shrink.
  // This is the DOM Surface's pinned-texture policy: the top level remains
  // exact at 1:1, while trilinear filtering and anisotropy control shimmer
  // during minification.
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.anisotropy = TEXTURE_ANISOTROPY
  texture.wrapS = mirrorU ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  texture.repeat.x = mirrorU ? -1 : 1

  const rejectPresentation = (
    requirement: PresentationRequirement,
    reason: string,
    warn?: (message: string) => void,
  ) => {
    const count = (rejected.get(requirement.transferId) ?? 0) + 1
    rejected.set(requirement.transferId, count)
    if (!warn || warned.has(requirement.transferId)) return
    warned.add(requirement.transferId)
    warn(
      `munari: FrameSurface transfer ${requirement.transferId} rejected a presentation draw (${reason})`,
    )
  }

  // The uploaded frame lives in the texture's storage. Once that is
  // released, or holds the blank stand-in, it names no frame until the next
  // upload does: kept, a tainted publish or an oversized resize left the
  // last clean frame earning receipts for a draw of something else.
  const releaseStorage = () => {
    texture.dispose()
    pendingFrame = null
    lastUploadedFrame = null
    labelled = new WeakMap()
  }

  const frameNow = (): FrameId => {
    const frame = source.currentFrame()
    return { sourceId: frame.sourceId, generation: frame.generation }
  }

  const unsubscribe = source.subscribe(() => {
    if (!active) return
    const store = {
      width: source.canvas.width,
      height: source.canvas.height,
    }
    // Checked before anything changes, so a check that throws leaves the
    // texture holding the frame its receipts name.
    const nowTainted = checksOrigin && !isOriginClean(source.canvas)
    if (uploadNeedsRealloc(allocation, store)) {
      // Three allocates a texture's GPU storage once, on WebGPU and on the
      // WebGL 2 fallback. Releasing it before Three sees this update makes a
      // resized canvas allocate at its new dimensions.
      releaseStorage()
      allocation = store
    }
    if (checksOrigin) {
      if (nowTainted !== tainted) {
        tainted = nowTainted
        // The image changes size, so its storage is reallocated too.
        releaseStorage()
        texture.image = tainted ? blankCanvas() : source.canvas
      }
      if (tainted) reportTaint()
    }
    if (tainted || oversized()) return
    texture.needsUpdate = true
    versionFrame = frameNow()
    // A demand frameloop has no next render until somebody asks for one.
    invalidate()
  })
  // CanvasTexture arms an update in its constructor. Re-arm after all format
  // fields are set so the complete birth state precedes renderer exposure.
  texture.needsUpdate = true
  // Publications coalesce: a version holds the canvas as of the last publish
  // before it uploads, which is the frame named when that publish bumped it.
  let versionFrame = frameNow()

  return {
    source,
    surfaceEpoch,
    texture,
    upload(renderer) {
      // An oversized upload fails on the GPU, and a tainted source uploads
      // the stand-in, so neither names a frame.
      if (!active || tainted || oversized()) return
      if (labelled.get(renderer) === texture.version) return
      // Three uploads only a version this renderer does not hold yet: one a
      // pipeline build uploaded before this draw is held already.
      renderer.initTexture(texture)
      labelled.set(renderer, texture.version)
      pendingFrame = versionFrame
      lastUploadedFrame = versionFrame
    },
    takeDrawReceipt() {
      if (!active || !pendingFrame) return null
      const frame = pendingFrame
      pendingFrame = null
      return { surfaceEpoch, frame }
    },
    beginPresentationPass(requirement, route, warn) {
      pendingPresentation = null
      if (!active || !requirement) return
      switch (route) {
        case 'empty':
          rejectPresentation(requirement, 'the geometry has nothing to draw', warn)
          return
        case 'warm-up':
        case 'color-off':
          rejectPresentation(requirement, 'material color writes are disabled', warn)
          return
        case 'no-host':
          rejectPresentation(requirement, 'off-screen render target', warn)
          return
        case 'now':
        case 'tail':
          pendingPresentation = requirement
          return
      }
    },
    takePresentationReceipt(warn) {
      if (!active || !pendingPresentation) return null
      const requirement = pendingPresentation
      pendingPresentation = null
      if (!lastUploadedFrame) {
        rejectPresentation(requirement, 'no uploaded frame', warn)
        return null
      }
      const receipt: PresentationReceipt = {
        transferId: requirement.transferId,
        frame: lastUploadedFrame,
        presentationRevision: requirement.presentationRevision,
        surfaceEpoch,
      }
      if (!presentationReceiptSatisfies(requirement, receipt)) {
        rejectPresentation(requirement, 'uploaded frame does not satisfy the requirement', warn)
        return null
      }
      return presented.has(presentationKey(receipt)) ? null : receipt
    },
    deliverPresentation(receipt) {
      // Marked here, not when the receipt is taken: the host discards a
      // deferred receipt whose frame never reached the screen, and the next
      // eligible draw must be able to present the same tuple.
      const key = presentationKey(receipt)
      if (!active || presented.has(key)) return false
      presented.add(key)
      return true
    },
    rejectedPresentationDraws(transferId) {
      return rejected.get(transferId) ?? 0
    },
    dispose() {
      if (!active) return
      active = false
      pendingFrame = null
      lastUploadedFrame = null
      pendingPresentation = null
      presented.clear()
      rejected.clear()
      warned.clear()
      unsubscribe()
      texture.dispose()
    },
  }
}

function presentationKey(receipt: PresentationReceipt): string {
  return [
    receipt.surfaceEpoch,
    receipt.transferId,
    receipt.presentationRevision,
    receipt.frame.sourceId,
    receipt.frame.generation,
  ].join(':')
}
