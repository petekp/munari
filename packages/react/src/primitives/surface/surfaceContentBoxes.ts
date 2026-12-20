// Surface content boxes — where a source's own content box lies inside its
// size box, kept per DOM read so each paint is mapped with the box it was
// captured with.
//
// Element capture draws a copy inside a store 2 CSS px larger than the
// element's box, at the box's sub-pixel phase (decisions.md #123). A paint
// captured before the box moved still holds the old box, and mapping it with
// the new one would select the wrong part of the store.
//
// Ownership: SurfaceSourceRuntime records the boxes and maps each upload with
// its own; the binding that builds the copy sets them.

import type { PaintPlacement } from '@munari/core'

/** A box inside the source's size box, in its CSS px from the top left. */
export interface SurfaceContentBox { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export interface ContentBoxHistory<Box extends SurfaceContentBox = SurfaceContentBox> {
  /** Use `box` from DOM read `read` on, keeping the box of `uploadedRead` and every later one. */
  set(read: number, uploadedRead: number, box: Box | null): void
  /** The box the paint that took DOM read `read` was captured with; null for the whole size box. */
  at(read: number): Box | null
  /**
   * A new source counts its reads from 1 again, and every one of them takes
   * the content set last: the newest box holds from read 0, and the older
   * ones, numbered by the old source, go.
   */
  restart(): void
}

export function createContentBoxHistory<Box extends SurfaceContentBox = SurfaceContentBox>(): ContentBoxHistory<Box> {
  // Each box from the read it starts at, oldest first.
  let boxes: { readonly read: number; readonly box: Box | null }[] = [{ read: 0, box: null }]
  return {
    set(read, uploadedRead, box) {
      let held = 0
      boxes.forEach((entry, i) => { if (entry.read <= Math.max(0, uploadedRead)) held = i })
      boxes = [...boxes.slice(held).filter(entry => entry.read < read), { read, box }]
    },
    at(read) {
      let box: Box | null = null
      for (const entry of boxes) if (entry.read <= read) box = entry.box
      return box
    },
    restart() {
      boxes = [{ read: 0, box: boxes.at(-1)?.box ?? null }]
    },
  }
}

/**
 * The texture's uv rect for `box` in a store held at `placement`. uv 0..1 is
 * the box for every material, the pad lies outside it, and the box's CSS px
 * land on its footprint in the store (`PaintPlacement`, #15, #97). With flipY, texture
 * v runs up from the store's bottom row.
 */
export function boxUvRect(placement: PaintPlacement, store: { readonly width: number; readonly height: number }, box: SurfaceContentBox) {
  const { origin, footprint } = placement
  const repeat = [(box.width * footprint[0]) / store.width, (box.height * footprint[1]) / store.height] as const
  const offset = [(origin[0] + box.x * footprint[0]) / store.width, 1 - (origin[1] + box.y * footprint[1]) / store.height - repeat[1]] as const
  return { repeat, offset }
}
