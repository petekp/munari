// GPU Studio fisheye panel — a 28-row queue under the shared fisheye lens
// (`../fisheye/fisheyeLaw.ts`), bent on the CPU through `Surface.deform(...)`
// on a mesh that `fisheyeMeshSegments` sizes to the law.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Surface,
  requestGpuFrame,
  type SurfaceFrameContext,
  type SurfacePose,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { SPRING_FISHEYE, createSpring } from '../../behaviors/spring'
import {
  FISHEYE_DEFAULTS,
  fisheyeDisplace,
  fisheyeDisplaceX,
  fisheyeMeshSegments,
  fisheyeScale,
  fisheyeSlope,
} from '../fisheye/fisheyeLaw'
import { fisheyeLensManifest } from './materials/fisheyeLens.material.gen'

export const FISHEYE_SIZE: readonly [number, number] = [360, 652]
const FISHEYE_MESH = fisheyeMeshSegments(FISHEYE_SIZE[0], FISHEYE_SIZE[1], FISHEYE_DEFAULTS)
export const FISHEYE_HEADER_H = 36
export const FISHEYE_ROW_H = 22
const FISHEYE_ROWS = Array.from({ length: 28 }, (_, i) => ({
  id: `M-${101 + i}`,
  title: `Surface queue item ${i + 1}`,
}))

const LENS_LIFT_PX = 18

/** One row of the panel under the lens: where it lands, how it tilts and shades, and how far it lifts toward the viewer. */
export function fisheyeRow(domY: number, focusDomY: number, amp: number) {
  const scale = fisheyeScale(domY, focusDomY, amp, FISHEYE_DEFAULTS)
  const lens = Math.max(0, (scale - 1) / Math.max(0.01, FISHEYE_DEFAULTS.amplitude - 1)) * 0.5
  return {
    warpedY: fisheyeDisplace(domY, focusDomY, amp, FISHEYE_DEFAULTS),
    slope: fisheyeSlope(domY, focusDomY, amp, FISHEYE_DEFAULTS),
    lens,
    z: lens * LENS_LIFT_PX,
  }
}

/** The lens as the last frame drew it. */
export interface FisheyeSnapshot {
  pose: SurfacePose
  focusDomY: number
  amp: number
  /** The row the frame aimed the lens at, null for none. */
  focusRow: number | null
  /** The lens stood at that aim: neither spring moved on the frame. */
  resting: boolean
}

interface FisheyePanelProps {
  readonly canvasId: string
  readonly onPresChange: (p: SurfacePresentation) => void
  readonly focusRowRef: React.MutableRefObject<number | null>
  /** While true, hover leaves the focus where it was set. */
  readonly focusPinnedRef: React.MutableRefObject<boolean>
  readonly fisheyeRef: React.MutableRefObject<FisheyeSnapshot | null>
}

export function FisheyePanel({ canvasId, onPresChange, focusRowRef, focusPinnedRef, fisheyeRef }: FisheyePanelProps) {
  const [filter, setFilter] = useState('')
  const [clickedRow, setClickedRow] = useState<number | null>(null)
  const [doneClicks, setDoneClicks] = useState(0)
  const slopeRef = useRef<Float32Array<ArrayBuffer> | null>(null)
  const lensRef = useRef<Float32Array<ArrayBuffer> | null>(null)

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return FISHEYE_ROWS
    return FISHEYE_ROWS.filter((r) => `${r.id} ${r.title}`.toLowerCase().includes(q))
  }, [filter])

  const focusSpring = useMemo(() => createSpring(FISHEYE_SIZE[1] / 2, SPRING_FISHEYE), [])
  const ampSpring = useMemo(() => createSpring(1, SPRING_FISHEYE), [])
  // A remount starts the springs over, so the last panel's lens is no snapshot of this one.
  useEffect(() => () => { fisheyeRef.current = null }, [fisheyeRef])

  const aimAt = (row: number | null) => {
    if (focusPinnedRef.current) return
    focusRowRef.current = row
    requestGpuFrame(canvasId)
  }

  const handleFrame = useCallback(
    (ctx: SurfaceFrameContext) => {
      ctx.setPose(ctx.basePose)
      const activeRow = focusRowRef.current
      const targetY = activeRow !== null ? FISHEYE_HEADER_H + (activeRow + 0.5) * FISHEYE_ROW_H : FISHEYE_SIZE[1] / 2
      const targetAmp = activeRow !== null ? FISHEYE_DEFAULTS.amplitude : 1
      focusSpring.setTarget(targetY)
      ampSpring.setTarget(targetAmp)
      const fActive = focusSpring.step(ctx.dtMs)
      const aActive = ampSpring.step(ctx.dtMs)
      const focusDomY = focusSpring.get().value
      const amp = ampSpring.get().value
      fisheyeRef.current = { pose: ctx.basePose, focusDomY, amp, focusRow: activeRow, resting: !fActive && !aActive }

      const vCount = ctx.geometry.vertexCount
      let slopes = slopeRef.current
      let lenses = lensRef.current
      if (!slopes || !lenses || slopes.length !== vCount) {
        slopes = new Float32Array(vCount)
        lenses = new Float32Array(vCount)
        slopeRef.current = slopes
        lensRef.current = lenses
      }
      const [w, h] = FISHEYE_SIZE
      // deform() visits a row's vertices in turn, so the terms that depend
      // on the row alone are computed once per row.
      let rowY = Number.NaN
      let row = fisheyeRow(h / 2, focusDomY, amp)
      ctx.deform((domX, domY, i) => {
        if (domY !== rowY) {
          rowY = domY
          row = fisheyeRow(domY, focusDomY, amp)
        }
        slopes[i] = row.slope
        lenses[i] = row.lens
        const warpedX = fisheyeDisplaceX(domX, domY, w / 2, focusDomY, amp, FISHEYE_DEFAULTS)
        return { x: warpedX, y: row.warpedY, z: row.z }
      })
      ctx.setExtraAttribute(0, slopes)
      ctx.setExtraAttribute(1, lenses)
      return fActive || aActive
    },
    [focusRowRef, fisheyeRef, focusSpring, ampSpring],
  )

  return (
    <div className="gpu-studio-stage">
      <div className="gpu-studio-controls">
        <span data-testid="fisheye-clicked">row: {clickedRow ?? 'none'}</span>
        <span data-testid="fisheye-done-count">done: {doneClicks}</span>
        <span data-testid="fisheye-visible-count">rows: {filtered.length}</span>
      </div>

      <div className="gpu-fisheye-wrap">
        <Surface
          canvasId={canvasId}
          inScene
          size={FISHEYE_SIZE}
          segments={FISHEYE_MESH}
          material={fisheyeLensManifest}
          onFrame={handleFrame}
          onPresentationChange={onPresChange}
        >
        <div
          className="gpu-fisheye-panel"
          onMouseLeave={() => aimAt(null)}
        >
          <div className="gpu-fisheye-header">
            <input
              data-testid="fisheye-filter"
              className="gpu-fisheye-filter"
              placeholder="Filter items..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          {filtered.map((row, i) => (
            <div
              key={row.id}
              data-testid={`fisheye-row-${i}`}
              className="gpu-fisheye-row"
              onMouseEnter={() => aimAt(i)}
              onClick={() => setClickedRow(i)}
            >
              <span className="gpu-fisheye-row-title">
                {row.id} {row.title}
              </span>
              <button
                type="button"
                data-testid={`fisheye-done-${i}`}
                className="gpu-fisheye-done"
                onClick={(e) => {
                  e.stopPropagation()
                  setDoneClicks((n) => n + 1)
                }}
              >
                Done
              </button>
            </div>
          ))}
        </div>
        </Surface>
      </div>
    </div>
  )
}
