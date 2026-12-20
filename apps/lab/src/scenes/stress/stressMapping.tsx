// Stress mapping — the canvas viewport and the screen-to-plane laws, read on a
// canvas that is resized and refitted to a new camera on every frame.
//
// The law: a canvas viewport is the canvas's client rect read live, with the
// camera distance that makes z = 0 that rect pixel for pixel (decisions.md
// #121), so a resize or a field-of-view change shows in the next read.
// `screenToPlane` and `planeToScreen` invert each other on it, a mesh placed
// by them draws under the screen point it was aimed at, and a match-dom
// Surface paints its page box on the same device pixels the page does, with
// no tolerance (#22, #44). The device pixel ratio and the capture scale a
// Surface reports are the ones the canvas and the capture use.
//
// The fault it exists for: a viewport cached at the last draw read a canvas
// 40, 80 px away from where it stood after an idle layout shift (2026-12-12,
// density.md #121), and a canvas whose corner sat off the device grid drew its
// Surfaces a pixel off the page (2026-12-05, #22). Both only show when the
// canvas moves or resizes while Surfaces are in the scene.
//
// Ownership: the harness judges; this section owns the fixture and its checks.
// Phase 1 uses the root binding, with its camera calibrated to the canvas by
// `cameraDistance`. Phase 2 repeats the viewport, placement and pixel-grid
// checks on `/gpu`, which has no capture-scale hook. The window's device pixel
// ratio is fixed by the gate (1), so a change of it is not exercised here.


import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { SurfaceCanvas, useSurfaceDevicePixelRatio } from '@petepetrash/munari'
import {
  requestGpuFrame, Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas, useSurfaceDevicePixelRatio as useGpuDevicePixelRatio,
} from '@petepetrash/munari/gpu'
import { CARD_HEIGHT, CARD_WIDTH, createCardRecords, StressCard } from './stressCard'
import { useStressScript, type StressSectionProps } from './stressHarness'
import {
  ARRANGEMENTS, boxFor, CARDS_PER_PRESSURE, GPU_ID, GRID_SHIFT_X, GRID_SHIFT_Y, canvasFits, describeRect, READY_LIMIT_MS, ROOT_ID, SETTLE_LIMIT_MS,
  type CanvasBox, type Marker, type SceneApi,
} from './stressMappingBase'
import { measureGpu, reportGpu } from './stressMappingChecksGpu'
import { measureCaptureScale, measureRoot, reportRoot } from './stressMappingChecksRoot'
import { type Rig } from './stressMappingRig'
import { Calibrator, Markers, RootCard } from './stressMappingThree'

export const CHECKS = [
  'both canvases ready',
  'the viewport is the canvas rect and its camera distance after every refit',
  'the viewport reports the window pixel ratio',
  'screenToPlane and planeToScreen invert each other on live viewports',
  'carryToPlane keeps the screen position and texelDemand scales with the plane',
  'a mesh placed by screenToPlane or planeToScreen draws under its screen point',
  'a match-dom Surface paints its page box on the page device pixels',
  'the capture scale follows the resolution and returns to the pixel ratio',
  'the /gpu viewport is the canvas rect and its camera distance after every refit',
  'a /gpu match-dom Surface paints its page box on the page device pixels',
  'pixelGridSnap lands a card corner on the device pixel the page paints',
] as const

interface MappingState {
  readonly arrangement: number
  readonly box: CanvasBox | null
  readonly markers: readonly Marker[]
  readonly resolution: number | undefined
}

export default function MappingSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const grid = useRef<HTMLDivElement>(null)
  const cells = useRef<(HTMLDivElement | null)[]>([])
  const canvasHost = useRef<HTMLDivElement>(null)
  const sceneApi = useRef<SceneApi | null>(null)
  const markersInScene = useRef<readonly Marker[] | null>(null)
  const gpuReady = useRef(false)
  const scale = useRef<readonly [number, number] | null>(null)
  const presentations = useRef<(string | null)[]>(Array.from({ length: count }, () => null))
  const [phase, setPhase] = useState<'root' | 'gpu'>('root')
  const [gpuRequested, setGpuRequested] = useState(false)
  const [gpuFrameloop, setGpuFrameloop] = useState<'demand' | 'manual'>('demand')
  const [state, setState] = useState<MappingState>({ arrangement: 0, box: null, markers: [], resolution: undefined })
  const devicePixelRatio = useSurfaceDevicePixelRatio()
  const reportedRatios = useRef<number[]>([])
  const gpuRatios = useRef<number[]>([])
  useEffect(() => { reportedRatios.current.push(devicePixelRatio) }, [devicePixelRatio])
  useLayoutEffect(() => {
    const element = grid.current
    if (!element) return
    setState((current) => (current.box ? current : { ...current, box: boxFor(element.getBoundingClientRect(), ARRANGEMENTS[0] ?? { margin: [0, 0, 0, 0], fov: 42 }) }))
  }, [])

  const ownCanvas = () => canvasHost.current?.querySelector('canvas') ?? null
  const refitBox = useRef<CanvasBox | null>(null)
  const canvasFitFault = () => {
    const canvas = ownCanvas()
    if (!canvas || !refitBox.current) return 'no canvas or no refit box'
    const rect = canvas.getBoundingClientRect()
    return canvasFits(rect, refitBox.current) ? null : `canvas ${describeRect(rect)} against box ${describeRect(refitBox.current)}`
  }

  const refit = (arrangement: number) => {
    const element = grid.current
    const next = ARRANGEMENTS[arrangement % ARRANGEMENTS.length]
    if (!element || !next) return null
    const box = boxFor(element.getBoundingClientRect(), next)
    refitBox.current = box
    setState((current) => ({ ...current, arrangement: arrangement % ARRANGEMENTS.length, box }))
    return next
  }

  const rig: Rig = {
    ctx, count, records, cells, ownCanvas, canvasFitFault, refit, sceneApi, presentations,
    showMarkers: (markers) => {
      setState((current) => ({ ...current, markers }))
      return ctx.until(() => markersInScene.current === markers, SETTLE_LIMIT_MS)
    },
    setResolution: (resolution) => setState((current) => ({ ...current, resolution })),
    scale,
  }

  useStressScript(ctx, finish, async () => {
    const rootReady = await ctx.until(() => sceneApi.current !== null && ownCanvas() !== null, READY_LIMIT_MS)
    if (!rootReady) {
      ctx.check('both canvases ready', false, `no root scene in ${READY_LIMIT_MS} ms`)
      return
    }
    const root = await measureRoot(rig)
    reportRoot(rig, root)
    await measureCaptureScale(rig)

    presentations.current.fill(null)
    setPhase('gpu')
    const gpuUp = await ctx.until(() => gpuReady.current && ownCanvas() !== null, READY_LIMIT_MS)
    ctx.check('both canvases ready', gpuUp, gpuUp ? 'the root scene and the /gpu canvas reported ready' : `no /gpu onReady in ${READY_LIMIT_MS} ms`)
    if (!gpuUp) return
    setGpuRequested(true)
    const gpuShown = await ctx.until(() => presentations.current.every((presentation) => presentation === 'scene'), SETTLE_LIMIT_MS)
    setGpuFrameloop('manual')
    await ctx.frames(3)
    const gpu = await measureGpu(rig, gpuShown)
    reportGpu(rig, root, gpu, reportedRatios.current, gpuRatios.current)
  })

  const arrangement = ARRANGEMENTS[state.arrangement] ?? ARRANGEMENTS[0]
  const fov = arrangement?.fov ?? 42
  const canvasStyle = state.box ? { position: 'fixed' as const, left: state.box.left, top: state.box.top, width: state.box.width, height: state.box.height } : null

  return (
    <div className="stress-grid" ref={grid} style={{ marginLeft: GRID_SHIFT_X, marginTop: GRID_SHIFT_Y }}>
      {records.map((record, index) => (phase === 'root'
        ? <RootCard key={index} index={index} record={record} resolution={index === 0 ? state.resolution : undefined} cells={cells} scale={scale} presentations={presentations} />
        : (
          <div key={index} className="stress-cell" ref={(element) => { cells.current[index] = element }} style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
            <GpuSurface canvasId={GPU_ID} inScene={gpuRequested} exclusive placement="match-dom" onStatusChange={(status) => { presentations.current[index] = status.presentation ?? `null(${status.waitingFor ?? status.reason ?? 'none'})` }}>
              <StressCard index={index} color="before" record={record} />
            </GpuSurface>
          </div>
        )))}
      {canvasStyle && phase === 'root' && (
        <div ref={canvasHost}>
          <SurfaceCanvas id={ROOT_ID} frameloop="demand" pointerMode="surfaces" softwareRendering="allow" style={canvasStyle}
            camera={{ position: [0, 0, 1000], fov, near: 1, far: 5000 }}>
            <Calibrator fov={fov} api={sceneApi} />
            <Markers markers={state.markers} inScene={markersInScene} />
          </SurfaceCanvas>
        </div>
      )}
      {canvasStyle && phase === 'gpu' && (
        <div ref={canvasHost}>
          <GpuSurfaceCanvas id={GPU_ID} frameloop={gpuFrameloop} pointerMode="surfaces" softwareRendering="allow" fov={fov} style={canvasStyle}
            onReady={() => { gpuReady.current = true; requestGpuFrame(GPU_ID) }} />
        </div>
      )}
      <GpuRatioProbe ratios={gpuRatios} active={phase === 'gpu'} />
    </div>
  )
}

function GpuRatioProbe({ ratios, active }: { ratios: RefObject<number[]>; active: boolean }) {
  const ratio = useGpuDevicePixelRatio()
  useEffect(() => {
    if (active) ratios.current.push(ratio)
  }, [ratio, active, ratios])
  return null
}
