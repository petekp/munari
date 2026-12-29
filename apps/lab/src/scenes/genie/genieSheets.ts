// Genie sheets — the materials the windows fly in, one set per window, made
// at load and worn again by every flight.
//
// The law: three writes a material instance's shader text the first time it
// compiles that instance, also when another instance already has the same
// pipeline. So a window keeps one material for the page's life, the prewarm
// builds that instance, and a flight only points its samplers and uniforms
// at the presenter it flies on.
//
// The fault, 2026-12-29 (Safari on an iPhone): each flight made its own
// material, and its shader text took about 135 ms of the wait before the
// window moved, on every press. Safari has no `scheduler.yield`, so three
// gives way to the next frame nine times during one build.
//
// Ownership: genieNodes.ts owns the shaders, GenieApp holds the set, the
// prewarm meshes keep the builds in three's cache, and a flight's material
// component writes the values. A window has one flight at a time, so its
// materials have one writer.

import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { texture, uniform } from 'three/tsl'
import {
  createGenieFilmMaterial,
  createGenieFilmPlacement,
  createGenieMaterial,
  createGenieShade,
  type GenieFilmNodes,
  type GenieFilmPlacement,
  type GenieShade,
  type GenieSheetNodes,
} from './genieNodes'
import { WIN_IDS } from './genieSchede'
import type { WinId } from './GenieGestures'

/** How hard the funnel has to be squeezing a row before its shadow goes.
 *
 *  Measured, and the measurement overturned the first answer. Reasoning
 *  from the drop's width said a 5px band stops reading as a shadow at
 *  about two rendered pixels, so the band was set to leave between row
 *  scales 0.45 and 0.20 — and shadow-travels then read the identical
 *  profile with the fade on and with it disabled. The reason is that a
 *  minified band does not stay crisp and merely narrow: the GPU averages
 *  it against the transparent margin outside it, so it loses ALPHA at
 *  the same time it loses width. Ink measured down the held funnel, one
 *  frame (2026-08-09, `--drop: 5px`):
 *
 *      row scale   1.00   0.80   0.77   0.69   0.63   0.52   ≤0.35
 *      shade ink    190     89     63     41     27     15       0
 *
 *  Half the shadow is gone by 0.80 and four fifths by 0.69, with none of
 *  that asked for — which is exactly the complaint, a shadow that
 *  dissolves into a grey haze down one flank instead of leaving. A fade
 *  under 0.45 had nothing left to fade. So the band is placed where the
 *  ink still exists: whole above 0.95, gone by 0.55, which LEADS the
 *  dissolution rather than trailing it and takes the smear with it. The
 *  ceiling stays clear of 1.0 for the reason it always did — a sheet at
 *  rest, and the whole first stretch of a flight, must be untouched.
 *
 *  The floor sits at 0.57 since the sheet's mesh began following its law
 *  (genieMeshSegments, 2026-12-09): the coarser mesh had drawn the loop up
 *  to 1.27 px off and hidden part of the flank's shade. shadow-travels then
 *  read 31 of shade ink on the flank at 0.55, 26 at 0.57 (27 on the old
 *  mesh at 0.55), against a crest of 146. */
export const SHADE_FADE: [number, number] = [0.57, 0.95]

/** One window's plain sheet. */
export interface GenieSheet extends GenieSheetNodes {
  readonly material: THREE.Material
  readonly shade: GenieShade
}

/** The film window's sheet, with its outer presenter's own material. */
export interface GenieFilmSheet extends GenieFilmNodes {
  /** Draws nothing: the outer presenter's pass is only evidence. */
  readonly outer: THREE.MeshBasicMaterial
  readonly placement: GenieFilmPlacement
  readonly shade: GenieShade
}

export interface GenieSheets {
  readonly windows: Readonly<Record<WinId, GenieSheet>>
  readonly film: GenieFilmSheet
}

// WebGPU copies an external image only from a canvas with a context.
function standInTexture(colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  canvas.getContext('2d')
  const standIn = new THREE.CanvasTexture(canvas)
  standIn.colorSpace = colorSpace
  standIn.premultiplyAlpha = true
  return standIn
}

function createSheet(capture: THREE.Texture): GenieSheet {
  const nodes: GenieSheetNodes = {
    map: texture(capture),
    radii: uniform(new THREE.Vector4()),
    size: uniform(new THREE.Vector2(1, 1)),
  }
  const shade = createGenieShade(SHADE_FADE)
  return { ...nodes, shade, material: createGenieMaterial(nodes, shade) }
}

interface OwnedSheets {
  readonly sheets: GenieSheets
  dispose(): void
}

function createSheets(): OwnedSheets {
  // In the formats the presenters upload: a DOM capture is encoded
  // (decisions.md #5), the film canvas decodes as sRGB. Two textures, because
  // three gives two nodes that start on one texture a single binding.
  const capture = standInTexture(THREE.NoColorSpace)
  const frame = standInTexture(THREE.SRGBColorSpace)
  // SAFETY: WIN_IDS lists every WinId, so every key is present.
  const windows = Object.fromEntries(WIN_IDS.map((win) => [win, createSheet(capture)])) as Record<WinId, GenieSheet>
  const placement = createGenieFilmPlacement()
  const shade = createGenieShade(SHADE_FADE)
  const film: GenieFilmSheet = {
    outer: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    ...createGenieFilmMaterial(capture, frame, placement, shade),
    placement,
    shade,
  }
  return {
    sheets: { windows, film },
    dispose() {
      for (const sheet of Object.values(windows)) sheet.material.dispose()
      film.outer.dispose()
      film.material.dispose()
      capture.dispose()
      frame.dispose()
    },
  }
}

/** The page's sheets, made after mount and disposed on unmount; null until
 *  made. Made in an effect so each set made is the set disposed: a state
 *  initializer runs twice under StrictMode and keeps one result. */
export function useGenieSheets(): GenieSheets | null {
  const [sheets, setSheets] = useState<GenieSheets | null>(null)
  useEffect(() => {
    const made = createSheets()
    setSheets(made.sheets)
    return made.dispose
  }, [])
  return sheets
}
