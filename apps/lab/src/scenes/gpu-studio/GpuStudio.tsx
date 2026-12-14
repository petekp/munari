// WebGPU Studio demo — showcases `@petepetrash/munari/gpu` + compiled
// Material Manifests installed by `munari add`, with zero Three/R3F/TypeGPU runtime.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Surface,
  SurfaceCanvas,
  SurfaceReveal,
  captureEngine,
  createSurfaceLight,
  getGpuHostStats,
  paintStats,
  requestGpuFrame,
  settleGpuFrames,
  simulateGpuDeviceLoss,
  stepGpuFrame,
  supportsCapture,
  type GpuHostStats,
  type GpuSettleResult,
  type GpuStepResult,
  getCanvasViewport,
  type SurfaceFrameContext,
  type SurfacePose,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { useLatest } from '../../lib/useLatest'
import { SPRING_FLIGHT, createSpring } from '../../behaviors/spring'
import { createLiftBehavior } from '../../behaviors/compose'
import { flightCardManifest } from './materials/flightCard.material.gen'
import { MaterialsPanel } from './gpuStudioMaterials'
import { GeniePanel, type GenieDebugSnapshot } from './gpuStudioGenie'
import {
  FISHEYE_HEADER_H,
  FISHEYE_ROW_H,
  FISHEYE_SIZE,
  FisheyePanel,
  type FisheyeSnapshot,
  fisheyeRow,
} from './gpuStudioFisheye'
import {
  FISHEYE_DEFAULTS,
  fisheyeDisplaceX,
} from '../fisheye/fisheyeLaw'
import { projectSurfaceLocalPoint } from './gpuStudioLaw'
import './gpuStudio.css'

const CANVAS_ID = 'gpu-studio'
type StudioTab = 'flight' | 'fisheye' | 'materials' | 'genie'

const FLIGHT_SIZE: readonly [number, number] = [340, 200]
const FLIGHT_SHADOW = { opacity: 0.34, blur: 16, elevationScale: 0.45, fadeCssShadow: true } as const

export interface GpuStudioHandle {
  readonly stats: () => GpuHostStats & { readonly paints: number }
  readonly capability: () => { readonly drawElementImage: boolean; readonly texElementSubImage2D: boolean }
  readonly simulateLoss: () => boolean
  readonly presentation: () => SurfacePresentation
  /** Aims the lens at a row and pins it there against hover; null unpins it. */
  readonly setFisheyeFocus: (rowIndex: number | null) => void
  readonly flightCornerPoint: () => { readonly x: number; readonly y: number } | null
  readonly flightActionPoint: () => { readonly x: number; readonly y: number } | null
  readonly flightShadowSamplePoint: () => { readonly x: number; readonly y: number } | null
  readonly fisheyePoint: (rowIndex: number, target?: 'row' | 'done') => { readonly x: number; readonly y: number } | null
  readonly fisheyeState: () => { readonly focusDomY: number; readonly amp: number; readonly focusRow: number | null; readonly resting: boolean } | null
  /** The fisheye row drawn at `clientY` under `lens`, by default the lens the last frame drew; null off the rows. */
  readonly fisheyeRowAt: (clientY: number, lens?: { readonly focusDomY: number; readonly amp: number }) => number | null
  readonly genieState: () => GenieDebugSnapshot | null
  readonly toggleGenie: () => void
  readonly step: (dtMs?: number) => GpuStepResult
  readonly settle: (options?: { readonly dtMs?: number; readonly maxSteps?: number }) => GpuSettleResult
}

declare global {
  interface Window {
    __gpuStudio?: GpuStudioHandle
  }
}

function readInitialTab(): StudioTab {
  const q = new URLSearchParams(window.location.search).get('tab')
  if (q === 'fisheye' || q === 'materials' || q === 'genie') return q
  return 'flight'
}

// How a tab's Surfaces enter: all at once on one frame, each on its own frame
// from the page look, or with the previous tab kept until the new one appears.
const TAB_ENTRIES = { together: 'Together', page: 'Page first', previous: 'Keep previous' } as const
type TabEntry = keyof typeof TAB_ENTRIES

function readEntry(value: string | null): TabEntry {
  return value === 'page' || value === 'previous' ? value : 'together'
}

function readInitialEntry(): TabEntry {
  return readEntry(new URLSearchParams(window.location.search).get('entry'))
}

function readInitialFrameloop(): 'demand' | 'manual' {
  return new URLSearchParams(window.location.search).get('frameloop') === 'manual' ? 'manual' : 'demand'
}

interface FlightPanelProps {
  readonly onPresChange: (p: SurfacePresentation) => void
  readonly flightRef: React.MutableRefObject<{ pose: SurfacePose } | null>
}

function FlightPanel({ onPresChange, flightRef }: FlightPanelProps) {
  const [lifted, setLifted] = useState(true)
  const [inScene, setInScene] = useState(true)
  const [note, setNote] = useState('Check Gate B14')
  const [count, setCount] = useState(0)
  const [pres, setPres] = useState<SurfacePresentation>('page')

  const liftedRef = useLatest(lifted)
  const inSceneRef = useLatest(inScene)

  const liftBehavior = useMemo(() => createLiftBehavior({ initialLifted: true, config: SPRING_FLIGHT }), [])
  const aeroSpring = useMemo(() => createSpring(18, SPRING_FLIGHT), [])
  const glossSpring = useMemo(() => createSpring(0.5, SPRING_FLIGHT), [])
  const initialFlightUniforms = useMemo(
    () => ({ aeroDir: [0.6, -0.8] as const, aeroAmt: 18, aeroReach: 170, gloss: 0.5 }),
    [],
  )

  useEffect(() => {
    if (lifted) {
      if (!inSceneRef.current) setInScene(true)
      liftBehavior.setLifted(true)
      aeroSpring.setTarget(18)
      glossSpring.setTarget(0.5)
    } else {
      liftBehavior.setLifted(false)
      aeroSpring.setTarget(0)
      glossSpring.setTarget(0)
    }
    requestGpuFrame(CANVAS_ID)
  }, [lifted, liftBehavior, aeroSpring, glossSpring, inSceneRef])

  const handleFrame = useMemo(
    () => (ctx: SurfaceFrameContext<typeof initialFlightUniforms>) => {
      if (!ctx.pageRect) return false
      // The lift starts from the page's pixels: until the scene presents, the
      // springs stand at rest, aimed where the panel wants them, so the first
      // scene frame is the flat card. Stepped through the lift's preparation,
      // the card was already raised, bent and glossed on that frame: 24,000 to
      // 134,000 pixels off the page (gate:handoff-fidelity, 2026-12-05).
      // flightRef reads the same rest pose, so it reports what the scene draws.
      const clockRuns = ctx.presentation === 'scene'
      const lifting = ctx.phase !== 'page'
      if (!clockRuns) {
        liftBehavior.snapLifted(false)
        aeroSpring.snap(0)
        glossSpring.snap(0)
        if (liftedRef.current) {
          liftBehavior.setLifted(true)
          aeroSpring.setTarget(18)
          glossSpring.setTarget(0.5)
        }
      }
      const liftActive = clockRuns ? liftBehavior.behavior(ctx) : lifting
      const aeroActive = clockRuns ? aeroSpring.step(ctx.dtMs) : lifting
      const glossActive = clockRuns ? glossSpring.step(ctx.dtMs) : lifting
      ctx.setUniforms({
        aeroDir: [0.6, -0.8],
        aeroAmt: aeroSpring.get().value,
        aeroReach: 170,
        gloss: glossSpring.get().value,
      })
      const v = liftBehavior.values()
      flightRef.current = {
        pose: {
          ...ctx.basePose,
          x: ctx.basePose.x + v.x,
          y: ctx.basePose.y + v.y,
          z: ctx.basePose.z + v.z,
          rx: (ctx.basePose.rx ?? 0) + v.rx,
          ry: (ctx.basePose.ry ?? 0) + v.ry,
        },
      }
      const anyActive = liftActive || aeroActive || glossActive
      if (!liftedRef.current && inSceneRef.current && !anyActive) {
        queueMicrotask(() => setInScene(false))
      }
      return anyActive
    },
    [liftBehavior, aeroSpring, glossSpring, flightRef, liftedRef, inSceneRef],
  )

  const handlePres = useCallback(
    (p: SurfacePresentation) => {
      setPres(p)
      onPresChange(p)
    },
    [onPresChange],
  )

  return (
    <div className="gpu-studio-stage">
      <div className="gpu-studio-controls">
        <button
          type="button"
          data-testid="flight-toggle"
          className="gpu-studio-btn"
          onClick={() => setLifted((v) => !v)}
        >
          {lifted ? 'Land card' : 'Lift card'}
        </button>
        <span data-testid="flight-pres">presentation: {pres}</span>
        <span data-testid="flight-count">clicks: {count}</span>
      </div>

      <Surface
        canvasId={CANVAS_ID}
        inScene={inScene}
        size={FLIGHT_SIZE}
        segments={[12, 12]}
        shadow={FLIGHT_SHADOW}
        material={flightCardManifest}
        uniforms={initialFlightUniforms}
        onFrame={handleFrame}
        onPresentationChange={handlePres}
      >
        <div className="gpu-flight-card" data-testid="flight-card-root">
          <div className="gpu-flight-header">
            <span>Flight MN-204</span>
            <span>On time</span>
          </div>
          <input
            data-testid="flight-note"
            className="gpu-flight-input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-label="Flight note"
          />
          <div className="gpu-flight-footer">
            <span>Seat 14A</span>
            <button
              type="button"
              data-testid="flight-action"
              className="gpu-studio-btn"
              onClick={() => setCount((c) => c + 1)}
            >
              Check in ({count})
            </button>
          </div>
        </div>
      </Surface>
    </div>
  )
}

function localOffsetInCard(panelSelector: string, childSelector: string, size: readonly [number, number]) {
  const panel = document.querySelector(panelSelector)
  const child = document.querySelector(childSelector)
  if (!panel || !child) return null
  const pr = panel.getBoundingClientRect()
  const cr = child.getBoundingClientRect()
  const cx = cr.left + cr.width / 2 - pr.left - size[0] / 2
  const cy = size[1] / 2 - (cr.top + cr.height / 2 - pr.top)
  return { cx, cy, domY: cr.top + cr.height / 2 - pr.top }
}

export function GpuStudioApp() {
  const [frameloop] = useState(readInitialFrameloop)
  const [tab, setTab] = useState<StudioTab>(readInitialTab)
  const [entry, setEntry] = useState<TabEntry>(readInitialEntry)
  const [pres, setPres] = useState<SurfacePresentation>('page')
  const [stats, setStats] = useState<GpuHostStats>(() => getGpuHostStats(CANVAS_ID))
  const light = useMemo(() => ({ key: createSurfaceLight({ follow: 'pointer' }) }), [])

  const flightRef = useRef<{ pose: SurfacePose } | null>(null)
  const fisheyeFocusRef = useRef<number | null>(null)
  const fisheyePinnedRef = useRef(false)
  const fisheyeRef = useRef<FisheyeSnapshot | null>(null)
  const genieDebugRef = useRef<(() => GenieDebugSnapshot) | null>(null)
  const genieToggleRef = useRef<(() => void) | null>(null)
  const presRef = useLatest<SurfacePresentation>(pres)
  // A snapshot rests only once a frame has drawn the lens still at the row
  // asked for now: until the next frame runs, a new focus leaves the old one
  // standing in the snapshot.
  const lensResting = (snap: FisheyeSnapshot) => snap.resting && snap.focusRow === fisheyeFocusRef.current

  useEffect(() => {
    window.__gpuStudio = {
      stats: () => ({
        ...getGpuHostStats(CANVAS_ID),
        paints: paintStats().reduce((total, entry) => total + entry.paints, 0),
      }),
      capability: () => ({ drawElementImage: supportsCapture() && captureEngine().native, texElementSubImage2D: false }),
      simulateLoss: () => simulateGpuDeviceLoss(CANVAS_ID),
      presentation: () => presRef.current,
      setFisheyeFocus: (row) => {
        fisheyeFocusRef.current = row
        fisheyePinnedRef.current = row !== null
        requestGpuFrame(CANVAS_ID)
      },
      flightCornerPoint: () => {
        const snap = flightRef.current
        const viewport = getCanvasViewport(CANVAS_ID)
        if (!snap || !viewport) return null
        return projectSurfaceLocalPoint(snap.pose, -FLIGHT_SIZE[0] / 2 + 2, FLIGHT_SIZE[1] / 2 - 2, 0, viewport)
      },
      flightActionPoint: () => {
        const snap = flightRef.current
        const viewport = getCanvasViewport(CANVAS_ID)
        if (!snap || !viewport) return null
        const off = localOffsetInCard('[data-testid="flight-card-root"]', '[data-testid="flight-action"]', FLIGHT_SIZE)
        if (!off) return null
        return projectSurfaceLocalPoint(snap.pose, off.cx, off.cy, 0, viewport)
      },
      flightShadowSamplePoint: () => {
        const snap = flightRef.current
        const viewport = getCanvasViewport(CANVAS_ID)
        if (!snap || !viewport) return null
        return projectSurfaceLocalPoint(
          { ...snap.pose, z: 0, rx: 0, ry: 0, rz: 0 },
          FLIGHT_SIZE[0] / 2 + 16,
          -FLIGHT_SIZE[1] / 2 + 24,
          -0.5,
          viewport,
        )
      },
      fisheyePoint: (rowIndex, target = 'row') => {
        const snap = fisheyeRef.current
        const viewport = getCanvasViewport(CANVAS_ID)
        if (!snap || !viewport) return null
        // A point read off a moving lens names where the row was, not where the
        // next frame draws it: gate:gpu clicked row 10 for row 9 that way on CI
        // (runs 48987426774 and 48993530741, 2026-12-12).
        if (!lensResting(snap)) {
          throw new Error(`fisheyePoint: the lens is still moving (focus ${snap.focusDomY}, amplitude ${snap.amp}); wait for fisheyeState().resting`)
        }
        const sel = target === 'done' ? `[data-testid="fisheye-done-${rowIndex}"]` : `[data-testid="fisheye-row-${rowIndex}"]`
        const off = localOffsetInCard('.gpu-fisheye-panel', sel, FISHEYE_SIZE)
        const baseX = target === 'done' && off ? off.cx : -40
        const domY = off ? off.domY : FISHEYE_HEADER_H + (rowIndex + 0.5) * FISHEYE_ROW_H
        const row = fisheyeRow(domY, snap.focusDomY, snap.amp)
        const warpedX = fisheyeDisplaceX(baseX, domY, 0, snap.focusDomY, snap.amp, FISHEYE_DEFAULTS)
        return projectSurfaceLocalPoint(snap.pose, warpedX, FISHEYE_SIZE[1] / 2 - row.warpedY, row.z, viewport)
      },
      fisheyeState: () => {
        const snap = fisheyeRef.current
        return snap ? { focusDomY: snap.focusDomY, amp: snap.amp, focusRow: snap.focusRow, resting: lensResting(snap) } : null
      },
      fisheyeRowAt: (clientY, lens) => {
        const snap = fisheyeRef.current
        const viewport = getCanvasViewport(CANVAS_ID)
        if (!snap || !viewport) return null
        const { focusDomY, amp } = lens ?? snap
        const screenY = (domY: number) => {
          const row = fisheyeRow(domY, focusDomY, amp)
          return projectSurfaceLocalPoint(snap.pose, 0, FISHEYE_SIZE[1] / 2 - row.warpedY, row.z, viewport).y
        }
        let top = 0
        let bottom = FISHEYE_SIZE[1]
        if (clientY < screenY(top) || clientY >= screenY(bottom)) return null
        for (let i = 0; i < 40; i++) {
          const mid = (top + bottom) / 2
          if (screenY(mid) <= clientY) top = mid
          else bottom = mid
        }
        return top < FISHEYE_HEADER_H ? null : Math.floor((top - FISHEYE_HEADER_H) / FISHEYE_ROW_H)
      },
      genieState: () => genieDebugRef.current?.() ?? null,
      toggleGenie: () => genieToggleRef.current?.(),
      step: (dtMs) => stepGpuFrame(CANVAS_ID, dtMs),
      settle: (options) => settleGpuFrames(CANVAS_ID, options),
    }
    return () => {
      delete window.__gpuStudio
    }
  }, [presRef])

  const refreshStats = () => setStats(getGpuHostStats(CANVAS_ID))

  return (
    <div className="gpu-studio-root">
      <SurfaceCanvas
        softwareRendering="allow"
        id={CANVAS_ID}
        frameloop={frameloop}
        pointerMode="surfaces"
        lighting={light}
        style={{ width: '100%', minHeight: '100vh' }}
      >
        <div className="gpu-studio-canvas-wrap">
          <header className="gpu-studio-topbar">
            <div className="gpu-studio-brand">
              <h1>Munari GPU Studio</h1>
              <span className="gpu-studio-badge">@petepetrash/munari/gpu</span>
            </div>

            <div className="gpu-studio-tabs">
              {(['flight', 'fisheye', 'materials', 'genie'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  data-testid={`tab-${t}`}
                  className="gpu-studio-tab"
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="gpu-studio-actions">
              <label className="gpu-studio-entry">
                Entry
                <select
                  data-testid="tab-entry"
                  className="gpu-studio-btn"
                  value={entry}
                  onChange={(event) => setEntry(readEntry(event.target.value))}
                >
                  {Object.entries(TAB_ENTRIES).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <span data-testid="studio-renders">renders: {stats.renderCount}</span>
              <button type="button" className="gpu-studio-btn" onClick={refreshStats}>
                Refresh stats
              </button>
              <button
                type="button"
                data-testid="simulate-loss"
                className="gpu-studio-btn"
                onClick={() => simulateGpuDeviceLoss(CANVAS_ID)}
              >
                Simulate device loss
              </button>
            </div>
          </header>

          <SurfaceReveal contentKey={tab} keepPrevious={entry === 'previous'} maxWaitMs={entry === 'page' ? 0 : undefined}>
            {tab === 'flight' && <FlightPanel onPresChange={setPres} flightRef={flightRef} />}
            {tab === 'fisheye' && (
              <FisheyePanel
                canvasId={CANVAS_ID}
                onPresChange={setPres}
                focusRowRef={fisheyeFocusRef}
                focusPinnedRef={fisheyePinnedRef}
                fisheyeRef={fisheyeRef}
              />
            )}
            {tab === 'materials' && <MaterialsPanel canvasId={CANVAS_ID} onPresChange={setPres} />}
            {tab === 'genie' && (
              <GeniePanel
                canvasId={CANVAS_ID}
                onPresChange={setPres}
                debugRef={genieDebugRef}
                toggleRef={genieToggleRef}
              />
            )}
          </SurfaceReveal>
        </div>
      </SurfaceCanvas>
    </div>
  )
}
