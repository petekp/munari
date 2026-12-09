// GPU Studio fisheye panel — a 28-row queue under the shared fisheye lens
// (`../fisheye/fisheyeLaw.ts`), bent on the CPU through `Surface.deform(...)`
// on a mesh that `fisheyeMeshSegments` sizes to the law.

import { useCallback, useMemo, useRef, useState } from 'react'
import {
  Surface,
  requestGpuFrame,
  type GpuViewport,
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

export interface FisheyeSnapshot {
  pose: SurfacePose
  viewport: GpuViewport
  focusDomY: number
  amp: number
}

interface FisheyePanelProps {
  readonly canvasId: string
  readonly onPresChange: (p: SurfacePresentation) => void
  readonly focusRowRef: React.MutableRefObject<number | null>
  readonly fisheyeRef: React.MutableRefObject<FisheyeSnapshot | null>
}

export function FisheyePanel({ canvasId, onPresChange, focusRowRef, fisheyeRef }: FisheyePanelProps) {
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
      fisheyeRef.current = { pose: ctx.basePose, viewport: ctx.viewport, focusDomY, amp }

      const vCount = ctx.geometry.vertexCount
      let slopes = slopeRef.current
      let lenses = lensRef.current
      if (!slopes || !lenses || slopes.length !== vCount) {
        slopes = new Float32Array(vCount)
        lenses = new Float32Array(vCount)
        slopeRef.current = slopes
        lensRef.current = lenses
      }
      const h = FISHEYE_SIZE[1]
      // deform() visits a row's vertices in turn, so the terms that depend
      // on the row alone are computed once per row.
      let rowY = Number.NaN
      let rowSlope = 0
      let rowLens = 0
      let rowWarpedY = 0
      ctx.deform((lx, ly, i) => {
        const domY = h / 2 - ly
        if (domY !== rowY) {
          rowY = domY
          const scale = fisheyeScale(domY, focusDomY, amp, FISHEYE_DEFAULTS)
          rowWarpedY = fisheyeDisplace(domY, focusDomY, amp, FISHEYE_DEFAULTS)
          rowSlope = (scale - 1) * Math.sign(focusDomY - domY || 1) * 0.45
          rowLens = Math.max(0, (scale - 1) / Math.max(0.01, FISHEYE_DEFAULTS.amplitude - 1)) * 0.5
        }
        slopes[i] = rowSlope
        lenses[i] = rowLens
        const warpedX = fisheyeDisplaceX(lx, domY, 0, focusDomY, amp, FISHEYE_DEFAULTS)
        return { x: warpedX, y: h / 2 - rowWarpedY, z: rowLens * 18 }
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
          onMouseLeave={() => {
            focusRowRef.current = null
            requestGpuFrame(canvasId)
          }}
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
              onMouseEnter={() => {
                focusRowRef.current = i
                requestGpuFrame(canvasId)
              }}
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
