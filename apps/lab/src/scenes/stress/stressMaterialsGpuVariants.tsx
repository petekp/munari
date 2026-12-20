// Stress materials (/gpu) variants — the table of manifest and finish variants the cells switch between.
//
// Owns the variant type, the eight lab manifests with their uniforms, the finish presets, and the cell indices that follow the table.

import { type ReactElement, type ReactNode } from 'react'
import { Surface, type MaterialManifest, type SurfaceFinish, type SurfaceFrameContext, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { bleedGlowManifest } from '../gpu-studio/materials/bleedGlow.material.gen'
import { fisheyeLensManifest } from '../gpu-studio/materials/fisheyeLens.material.gen'
import { flightCardManifest } from '../gpu-studio/materials/flightCard.material.gen'
import { foilManifest } from '../gpu-studio/materials/foil.material.gen'
import { glassRefractManifest } from '../gpu-studio/materials/glassRefract.material.gen'
import { lacquerLtcManifest } from '../gpu-studio/materials/lacquerLtc.material.gen'
import { suckCopyManifest } from '../candidates/suckCopy.material.gen'
import { selectionBeadManifest } from '../selection/selectionBead.material.gen'
import { finishes } from '../material-finishes/recipe/finishes'
import { BLEED_PX, CANVAS_ID, CELL_HEIGHT, CELL_WIDTH, EXTRA_MESH_SEGMENTS, FISHEYE_EXTRA_ATTRIBUTES } from './stressMaterialsGpuConstants'

export interface Variant {
  readonly name: string
  readonly kind: 'unlit' | 'manifest' | 'finish'
  readonly drawManifest?: (props: ManifestSurfaceProps) => ReactElement
  readonly finish?: SurfaceFinish
  readonly bleed?: number
  /**
   * The manifest draws from per-frame data a scene computes (selection rects
   * measured from prose), and with its initial values draws no pixel. The cell
   * checks that it builds and raises no error, and that it stays transparent.
   */
  readonly drawsNothingUndriven?: boolean
  /** Per-vertex attributes the manifest declares beyond position and uv; the cell fills each with a constant. */
  readonly extraAttributes?: number
  /**
   * The manifest draws only where its content is clear, as glass behind HTML
   * does, so over the opaque content its pixels equal the unlit draw. The cell
   * gives it content of the same color at partial alpha; the checks compare
   * RGB only, so the content alone still reads as the unlit draw.
   */
  readonly translucentContent?: boolean
}

export interface ManifestSurfaceProps {
  readonly children: ReactNode
  readonly bleed: number | undefined
  readonly segments: typeof EXTRA_MESH_SEGMENTS | undefined
  readonly onFrame: ((frame: SurfaceFrameContext) => void) | undefined
  readonly onStatusChange: (status: SurfaceStatus) => void
}

interface ManifestVariantOptions<TValues> {
  readonly uniforms?: TValues
  readonly bleed?: number
  readonly extraAttributes?: number
  readonly drawsNothingUndriven?: boolean
  readonly translucentContent?: boolean
}

function manifestVariant<TValues>(name: string, manifest: MaterialManifest<TValues>, options: ManifestVariantOptions<TValues> = {}): Variant {
  const { uniforms, ...variant } = options
  return {
    name,
    kind: 'manifest',
    ...variant,
    drawManifest: (props) => <Surface canvasId={CANVAS_ID} inScene placement="match-dom" material={manifest} uniforms={uniforms} {...props} />,
  }
}

export const MANIFEST_VARIANTS: readonly Variant[] = [
  manifestVariant('bleedGlow', bleedGlowManifest, { bleed: BLEED_PX }),
  manifestVariant('fisheyeLens', fisheyeLensManifest, { extraAttributes: FISHEYE_EXTRA_ATTRIBUTES }),
  manifestVariant('flightCard', flightCardManifest, { uniforms: { aeroDir: [0.6, -0.8], aeroAmt: 18, aeroReach: 170, gloss: 0.5 } }),
  manifestVariant('foil', foilManifest),
  manifestVariant('glassRefract', glassRefractManifest, { translucentContent: true, uniforms: { tint: [0.88, 0.95, 1], amount: 0.34, shift: [0.05, 0.03], highlight: 0.24 } }),
  manifestVariant('lacquerLtc', lacquerLtcManifest),
  manifestVariant('suckCopy', suckCopyManifest, { uniforms: { cursor: [CELL_WIDTH / 2, CELL_HEIGHT / 2], sway: [6, 3], paramsA: [0.5, 170, 0.3, 0.3], paramsB: [0.42, 0.1, 48, 0.85] } }),
  manifestVariant('selectionBead', selectionBeadManifest, { drawsNothingUndriven: true }),
]
export const FINISH_VARIANTS: readonly Variant[] = Object.entries(finishes).map(([name, finish]) => ({ name, kind: 'finish', finish }))
export const VARIANTS: readonly Variant[] = [...MANIFEST_VARIANTS, ...FINISH_VARIANTS]
export const UNLIT: Variant = { name: 'unlit', kind: 'unlit' }

export const EXTRA_CELLS = 6
export const VARIANT_CELLS = VARIANTS.length
export const DATA_CELL = VARIANT_CELLS
export const DOM_CELL = VARIANT_CELLS + 1
export const VIDEO_CELL = VARIANT_CELLS + 2
export const DRIVER_CELL = VARIANT_CELLS + 3
export const WITHHELD_ATTRIBUTES_CELL = VARIANT_CELLS + 4
export const SHORT_ATTRIBUTES_CELL = VARIANT_CELLS + 5
export const UNFIT_ATTRIBUTE_CELLS: readonly number[] = [WITHHELD_ATTRIBUTES_CELL, SHORT_ATTRIBUTES_CELL]
export const CELL_COUNT = VARIANT_CELLS + EXTRA_CELLS
