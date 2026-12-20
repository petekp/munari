// Knobs live anchors — the panel's anchor boxes as the resize handler last
// laid them out, and where each piece of face hardware stands from them.
//
// The law: the committed anchor receipt places pixels, and the live layout
// places hardware. A resize lays out the panel in the pointer event, and the
// receipt follows only once a paint of that layout commits its anchors, so
// hardware that waits for the receipt stands at the old layout's wells.
// Anything cut around that hardware, such as the face shade's holes, stands
// where the hardware stands, from the same function.
//
// The fault, 2026-12-19: the shade cut its holes from the receipt while the
// readout windows followed the live layout. In 52 of 250 drawn frames of a
// grip drag across both breakpoints a hole stood more than 1 device px off
// its window, at most 618 (M2, Chrome 159, DSF 2).
//
// Ownership: `KnobsApp`'s resize handler writes the layout; Knobs.tsx's
// `KnobsAnchorCorrection` and `FaceShade` read it through the context.

import { createContext, type RefObject } from 'react'
import type { SourceUvRect } from '@petepetrash/munari'

export interface LiveKnobsAnchorMap {
  readonly [key: string]: SourceUvRect
}

export interface LiveKnobsAnchorLayout {
  anchors: RefObject<LiveKnobsAnchorMap>
  size: RefObject<{ w: number; h: number }>
}

// The anchor receipt remains the authority for captured pixels. This local
// layout channel exists for the frames after a resize layout but before a
// paint of that layout commits its anchors: physical hardware must follow
// the live wells instead of waiting at its previous receipt.
export const LiveKnobsAnchorContext = createContext<LiveKnobsAnchorLayout | null>(null)

/** A box's center on the face, CSS px from the face's center, y up. */
export function faceCenter(rect: SourceUvRect, size: { w: number; h: number }) {
  return {
    x: ((rect.uMin + rect.uMax) / 2 - 0.5) * size.w,
    y: ((rect.vMin + rect.vMax) / 2 - 0.5) * size.h,
  }
}

/**
 * Where the anchor `name` stands on the face now: on the live layout's box
 * when the resize handler measured one, else on the painted box. Every piece
 * of face hardware stands here, so anything cut around that hardware — the
 * shade's holes — must be placed here too, or it parts from the hardware for
 * as long as the receipt trails the layout.
 */
export function liveFaceCenter(
  layout: LiveKnobsAnchorLayout | null,
  name: string,
  painted: SourceUvRect,
  face: { w: number; h: number },
) {
  const live = layout?.anchors.current[name]
  const size = layout?.size.current
  if (live && size && size.w > 0 && size.h > 0) return faceCenter(live, size)
  return faceCenter(painted, face)
}

/** The DOM boxes after the current forced layout, normalized to the panel. */
export function collectLiveKnobsAnchors(root: HTMLElement, base: DOMRect): LiveKnobsAnchorMap {
  const anchors: Record<string, SourceUvRect> = {}
  for (const element of root.querySelectorAll<HTMLElement>('[data-munari-anchor]')) {
    const key = element.dataset.munariAnchor
    if (!key) continue
    const box = element.getBoundingClientRect()
    anchors[key] = {
      uMin: (box.left - base.left) / base.width,
      vMin: 1 - (box.bottom - base.top) / base.height,
      uMax: (box.right - base.left) / base.width,
      vMax: 1 - (box.top - base.top) / base.height,
      cssWidth: box.width,
      cssHeight: box.height,
    }
  }
  return anchors
}
