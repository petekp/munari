// The left picture — a disposed source runtime's texture, still holding its
// last upload, kept for the next runtime that captures the same element.
//
// The law: someone draws in every phase (decisions.md #28), and a replaced
// source cannot paint before the next frame. Its successor samples this
// picture until its own first upload. Without it, a Surface switched back to
// a handle already in the scene drew a blank card for one page frame: 6 of 6
// recordings, both engines, 2026-12-01 (probe:api-regressions handle-switch).
//
// Ownership: `surfaceSourceRuntime.ts` leaves and adopts pictures and decides
// when storage may change. This module only keeps them, keyed by content.

import type * as THREE from 'three'

export interface TextureAllocation { width: number; height: number; mips: boolean }

/** A disposed runtime's texture, still holding its last upload, and what that storage was cut for. */
interface LeftPicture { readonly texture: THREE.CanvasTexture; readonly alloc: TextureAllocation }

const leftPictures = new WeakMap<HTMLElement, LeftPicture>()

// The successor of a handle switch or a remount is created in the same task.
// A picture nobody adopts by the next frame belongs to content that left.
export function leavePicture(content: HTMLElement, picture: LeftPicture) {
  leftPictures.get(content)?.texture.dispose()
  leftPictures.set(content, picture)
  requestAnimationFrame(() => {
    if (leftPictures.get(content) !== picture) return
    leftPictures.delete(content)
    picture.texture.dispose()
  })
}

export function adoptPicture(content: HTMLElement, canvas: HTMLCanvasElement): LeftPicture | null {
  const picture = leftPictures.get(content) ?? null
  if (!picture) return null
  leftPictures.delete(content)
  // The same Source keeps the same GPU storage. Its old pixels stay there
  // until this canvas paints and the runtime marks it ready again.
  picture.texture.image = canvas
  return picture
}
