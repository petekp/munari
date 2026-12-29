// Genie film composite — the mesh that draws the film window in flight:
// the window's captured chrome with the one persistent film canvas in the
// box its `film` anchor names. Flight (Genie.tsx) owns the geometry, the
// receipts and when the composite may write color.

import { useEffect } from 'react'
import type * as THREE from 'three'
import type { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  type PresentationReceipt,
  type SourceUvRect,
  useSurfaceAnchorSet,
  useSurfaceChrome,
  useSurfaceRefresh,
  useSurfaceSourceRoot,
  useSurfaceTexture,
} from '@petepetrash/munari'
import { FrameSurface, paintStats, type FrameDrawReceipt } from '@petepetrash/munari/advanced'
import { filmPageSheet, probeFilm, REORDER_PROBE } from './genieFilmProbe'
import type { GenieFlight } from './genieFlight'
import { FilmCompositeMaterial } from './GenieFilmMaterial'
import type { SheetPlaneArgs } from './genieSheetDeform'
import type { GenieFilmSheet } from './genieSheets'

/** The film's own box inside the window capture, named on the canvas that
 *  holds it. One key, but the transaction rule is the point: the composite
 *  is withheld until a whole set describes the generation on this
 *  geometry, so the shader can never cut a hole where the film used to be. */
const FILM_ANCHORS = ['film'] as const

interface FilmCompositeProps {
  f: GenieFlight
  sheet: GenieFilmSheet
  plane: SheetPlaneArgs
  /** The name the outer Surface paints under — the paint ledger's key. */
  paintName: string
  token: number
  geometry: React.RefObject<THREE.PlaneGeometry | null>
  material: React.RefObject<MeshBasicNodeMaterial | null>
  onFrameDrawn: (receipt: FrameDrawReceipt) => void
  onPresented: (receipt: PresentationReceipt) => void
  onAnchor: (uv: SourceUvRect | null) => void
}

/**
 * The outer presenter supplies static window chrome; this supplies the one
 * persistent film canvas, and it is the mesh that actually writes the
 * window's pixels. Both the upload-to-draw receipt and the qualified
 * default-framebuffer presentation receipt are earned here, because the
 * frame that shows the frozen generation is the frame the page may let go.
 */
export function FilmComposite({
  f,
  sheet,
  plane,
  paintName,
  token,
  geometry,
  material,
  onFrameDrawn,
  onPresented,
  onAnchor,
}: FilmCompositeProps) {
  const film = f.film
  const chromeTexture = useSurfaceTexture()
  const { width, height } = useSurfaceChrome()
  const captureRoot = useSurfaceSourceRoot()
  const anchorSet = useSurfaceAnchorSet(FILM_ANCHORS)
  const uv = anchorSet?.anchors.film ?? null
  const refreshCapture = useSurfaceRefresh()

  // React Doctor's no-pass-data-to-parent warning is intentional. The
  // anchor transaction commits in the Surface presenter tree, while the
  // film compositor that owns the mesh is its parent. The reorder browser
  // gate proves this effect publishes one complete painted generation and
  // withholds the stale set while the DOM moves.
  useEffect(() => {
    if (!anchorSet || !uv) {
      onAnchor(null)
      return
    }
    // The reorder probe is the only reader of the two stages. It moves the
    // film inside a sheet that keeps its box, so nothing but a freshly
    // collected set can say where the film went.
    const sheet = captureRoot?.querySelector<HTMLElement>('.gen-sheet') ?? null
    const reordering = REORDER_PROBE && sheet !== null && sheet.dataset.anchorReorder !== 'true'
    // Withheld while the reorder is pending: this set is true of pixels the
    // probe is about to move, and drawing on it would put the film where
    // the content no longer is.
    onAnchor(reordering ? null : uv)
    probeFilm({
      type: 'outer-anchor',
      token,
      stage: reordering ? 'before-reorder' : 'accepted',
      generation: paintStats().find((stat) => stat.label === paintName)?.paints ?? 0,
      paintedSize: anchorSet.paintedSize,
      anchor: uv,
    })
    const pageSheet = filmPageSheet.current
    if (reordering && pageSheet) {
      pageSheet.dataset.anchorReorder = 'true'
      // A scripted same-size reorder sends none of the signals a source
      // that is not live follows, and this window's source is not live.
      // So the probe asks for a fresh copy and capture, as an app must.
      // Without the ask, the gate passed only when the source's settle
      // re-cut happened to request a paint after the move. In a Linux
      // container on SwiftShader the re-cut came 238 ms before the move,
      // and the move was never captured (2026-11-22, Chrome 158).
      refreshCapture()
    }
  }, [anchorSet, uv, onAnchor, captureRoot, paintName, token, refreshCapture])

  if (!film) return null
  return (
    <FrameSurface
      frame={film.source}
      material="none"
      // Under the outer presenter, which draws nothing and reports last:
      // its presentation is what releases the page, and the page may not
      // let go until this composite has already written the frame.
      renderOrder={1}
      frustumCulled={false}
      raycast={() => {}}
      onFrameDrawn={onFrameDrawn}
      presentation={film.presentation}
      onPresented={onPresented}
    >
      <planeGeometry ref={geometry} args={plane} />
      <FilmCompositeMaterial
        ref={material}
        sheet={sheet}
        chromeTexture={chromeTexture}
        filmRadius={film.radius}
        uv={uv}
        shade={f.shade}
        width={width}
        height={height}
      />
    </FrameSurface>
  )
}
