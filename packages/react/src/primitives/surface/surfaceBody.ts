// Surface body — the custom properties that say who paints a Surface's body,
// on the page copy and in the capture, for both bindings.
//
// The law: a finish with a color paints the body in the scene. The page copy
// holds `--munari-body` at that color and the finish's `pageLook` as
// `--munari-body-image` and `--munari-body-shadow`; the capture holds
// `transparent` and `none`, so the lit scene is the same with or without a
// page look. A finish without a color leaves all three unset in both places.
// The /gpu copy of this law wrote only `--munari-body`, so a finish's page
// look never reached the page on /gpu (architecture review G2, 2026-12-11).
//
// Ownership: this module owns the values. The root binding writes them from
// `useBodyColor` (surfaceBodyColor.ts); the /gpu binding writes the page
// copy's in `buildSurfaceSlotStyle` and the capture's in `syncMaterialBody`.
// Each binding repaints its own capture after a write that changed a value.

import type { FinishValues, SurfaceFinish } from './surfaceFinish'

export type CustomProperties = { [property: `--${string}`]: string | number | undefined }

interface BodyProperties {
  readonly '--munari-body': string
  readonly '--munari-body-image': string
  readonly '--munari-body-shadow': string
}

/** Who paints a Surface's body: the finish's color and its page look, both null when the HTML paints it. */
export interface SurfaceBody {
  readonly color: string | null
  readonly look: FinishValues['pageLook']
}

export const HTML_BODY: SurfaceBody = { color: null, look: null }

export function finishBody(finish: SurfaceFinish | null | undefined): SurfaceBody {
  return { color: finish?.color ?? null, look: finish?.pageLook ?? null }
}

/** The body's custom properties on the page, or in the capture; '' leaves one unset. */
export function bodyProperties({ color, look }: SurfaceBody, onPage: boolean): BodyProperties {
  if (color === null) return { '--munari-body': '', '--munari-body-image': '', '--munari-body-shadow': '' }
  if (!onPage) return { '--munari-body': 'transparent', '--munari-body-image': look ? 'none' : '', '--munari-body-shadow': look ? 'none' : '' }
  return { '--munari-body': color, '--munari-body-image': look?.image ?? '', '--munari-body-shadow': look?.shadow ?? '' }
}

/** Writes the body's properties on `element`; true when one changed, so its capture owes a paint. */
export function writeBodyProperties(element: HTMLElement, body: SurfaceBody, onPage: boolean): boolean {
  let changed = false
  for (const [property, next] of Object.entries(bodyProperties(body, onPage))) {
    if (element.style.getPropertyValue(property) === next) continue
    changed = true
    if (next === '') element.style.removeProperty(property)
    else element.style.setProperty(property, next)
  }
  return changed
}

/** The page slot's style: the body properties that are set, and the slot's text layer. */
export function pageSlotStyle(body: SurfaceBody): CustomProperties & { readonly willChange: 'transform' } {
  return {
    ...Object.fromEntries(Object.entries(bodyProperties(body, true)).filter(([, value]) => value !== '')),
    // The page paints the slot's text with grayscale antialiasing, as the
    // canvas copy does; without a layer, Chrome on Linux paints it with LCD
    // subpixel antialiasing, and every handoff switched the text's
    // antialiasing (decisions.md #89).
    willChange: 'transform',
  }
}
