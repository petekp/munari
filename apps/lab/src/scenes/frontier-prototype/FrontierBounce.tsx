// Variant 05: Lateral light bounce across adjacent reflective WebGPU Surfaces
// on `@petepetrash/munari/gpu` (`zero Three.js`).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import {
  SurfaceCanvas,
  createDynamicManifestDriver,
  requestGpuFrame,
  supportsCapture,
  useGpuDomTexture,
} from '@petepetrash/munari/gpu'
import { frontierBounceManifest } from './frontierBounce.material.gen'
import {
  BounceEmitterSpecimen,
  BounceFilmstrip,
  BounceInspectorPane,
  BounceNavSidebar,
  BounceTopToolbar,
  SYNTH_HUES,
  type SynthHueId,
} from './FrontierBouncePanes'
import { BOUNCE_SPECIMENS, type BounceSpecimenId } from './frontierBounceSpecimens'
import {
  bouncePresetOffset,
  clampBounceOffset,
  computeBounceSeamGaps,
  measureBounceStageDom,
  type BounceOffset,
  type BouncePosePreset,
  type BounceSeamGaps,
} from './frontierBounceLaw'
import { BouncePaneSurface } from './FrontierBouncePresenter'
import { FrontierBounceTweaks } from './FrontierBounceTweaks'
import { bounceTuningFor, type BounceFinishId, type MutableBounceTuning } from './frontierBounceTuning'
import { useReducedMotion } from '../../lib/useReducedMotion'
import './frontierBounce.css'

const CANVAS_ID = 'frontier-bounce'

function useSlotSize(
  ref: { readonly current: HTMLElement | null },
  fallbackW: number,
  fallbackH: number,
): readonly [number, number] {
  const [size, setSize] = useState<readonly [number, number]>([fallbackW, fallbackH])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const measure = () => {
      const r = el.getBoundingClientRect()
      const nw = Math.max(1, Math.round(r.width))
      const nh = Math.max(1, Math.round(r.height))
      setSize((prev) => (prev[0] === nw && prev[1] === nh ? prev : [nw, nh]))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])

  return size
}

export function FrontierBounce() {
  const supported = supportsCapture()
  const reducedMotion = useReducedMotion()

  const [specimenId, setSpecimenId] = useState<BounceSpecimenId>('starry-night')
  const [activeFolder, setActiveFolder] = useState('Pictures')
  const [finish, setFinish] = useState<BounceFinishId>('satin')
  const [boosted, setBoosted] = useState(false)
  const [synthHueId, setSynthHueId] = useState<SynthHueId>('cyan')
  const [synthNote, setSynthNote] = useState('Live HTML lights the glass beside it')
  const [gaps, setGaps] = useState<BounceSeamGaps>({ leftPx: 88, topPx: 68, rightPx: 88 })
  const [emitterDims, setEmitterDims] = useState<readonly [number, number]>([516, 360])

  const stageRef = useRef<HTMLDivElement>(null)
  const navSlotRef = useRef<HTMLDivElement>(null)
  const topSlotRef = useRef<HTMLDivElement>(null)
  const inspSlotRef = useRef<HTMLDivElement>(null)
  const laneRef = useRef<HTMLDivElement>(null)
  const emitterWrapRef = useRef<HTMLDivElement>(null)
  const offsetRef = useRef<BounceOffset>({ x: 0, y: 0 })
  const dragStartRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null)
  const glideRafRef = useRef<number>(0)
  const tuningRef = useRef<MutableBounceTuning>({ ...bounceTuningFor('satin', false) })

  const wakeCanvas = useCallback(() => {
    requestGpuFrame(CANVAS_ID)
  }, [])

  const emitterTex = useGpuDomTexture({
    size: emitterDims,
    resolution: 0.25,
    mipmaps: true,
    format: 'rgba8unorm-srgb',
    onPaint: wakeCanvas,
  })

  const bounceDriver = useMemo(
    () =>
      createDynamicManifestDriver(frontierBounceManifest, [
        {
          textureBinding: 2,
          samplerBinding: 1,
          filter: 'linear',
          mipmapFilter: 'linear',
          getView: (renderer) => emitterTex.getView(renderer),
        },
      ]),
    [emitterTex],
  )

  useEffect(() => {
    tuningRef.current = { ...bounceTuningFor(finish, boosted) }
    wakeCanvas()
  }, [finish, boosted, wakeCanvas])

  const navSize = useSlotSize(navSlotRef, 216, 560)
  const topSize = useSlotSize(topSlotRef, 800, 46)
  const inspSize = useSlotSize(inspSlotRef, 252, 514)

  const cancelGlide = useCallback(() => {
    if (glideRafRef.current) {
      cancelAnimationFrame(glideRafRef.current)
      glideRafRef.current = 0
    }
  }, [])

  useEffect(() => cancelGlide, [cancelGlide])

  const applyOffsetDom = useCallback(
    (next: BounceOffset, commitReadout: boolean) => {
      const metrics = measureBounceStageDom(
        stageRef.current,
        laneRef.current,
        emitterWrapRef.current,
        inspSlotRef.current,
      )
      const clamped = metrics ? clampBounceOffset(next, metrics) : next
      offsetRef.current = clamped
      if (emitterWrapRef.current) {
        emitterWrapRef.current.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`
      }
      if (commitReadout && metrics) {
        setGaps(computeBounceSeamGaps(clamped, metrics))
        const nw = Math.round(metrics.emitterWidth)
        const nh = Math.round(metrics.emitterHeight)
        setEmitterDims((prev) => (prev[0] === nw && prev[1] === nh ? prev : [nw, nh]))
      }
      wakeCanvas()
    },
    [wakeCanvas],
  )

  useLayoutEffect(() => {
    const syncLayout = () => applyOffsetDom(offsetRef.current, true)
    syncLayout()
    const ro = new ResizeObserver(syncLayout)
    if (stageRef.current) ro.observe(stageRef.current)
    if (laneRef.current) ro.observe(laneRef.current)
    if (emitterWrapRef.current) ro.observe(emitterWrapRef.current)
    if (inspSlotRef.current) ro.observe(inspSlotRef.current)
    return () => ro.disconnect()
  }, [applyOffsetDom])

  const mountedEmitRef = useRef(false)
  useLayoutEffect(() => {
    if (!mountedEmitRef.current) {
      mountedEmitRef.current = true
      return
    }
    emitterTex.refresh()
    wakeCanvas()
  }, [specimenId, synthHueId, synthNote, emitterTex, wakeCanvas])

  const selectSpecimen = useCallback((next: BounceSpecimenId, folderOverride?: string) => {
    setSpecimenId(next)
    const folder = folderOverride ?? BOUNCE_SPECIMENS.find((s) => s.id === next)?.folder
    if (folder) setActiveFolder(folder)
  }, [])

  const stepSpecimen = useCallback(
    (delta: -1 | 1) => {
      const idx = BOUNCE_SPECIMENS.findIndex((s) => s.id === specimenId)
      const next =
        BOUNCE_SPECIMENS[(idx + delta + BOUNCE_SPECIMENS.length) % BOUNCE_SPECIMENS.length]
      if (next) selectSpecimen(next.id)
    },
    [specimenId, selectSpecimen],
  )

  const snapPose = useCallback(
    (preset: BouncePosePreset) => {
      cancelGlide()
      const metrics = measureBounceStageDom(
        stageRef.current,
        laneRef.current,
        emitterWrapRef.current,
        inspSlotRef.current,
      )
      if (!metrics) return
      const target = bouncePresetOffset(preset, metrics)
      const from = offsetRef.current
      if (reducedMotion || (Math.abs(target.x - from.x) < 1 && Math.abs(target.y - from.y) < 1)) {
        applyOffsetDom(target, true)
        return
      }
      const startAt = performance.now()
      const durationMs = 220
      const step = (now: number) => {
        const t = Math.min(1, (now - startAt) / durationMs)
        const ease = 1 - Math.pow(1 - t, 3)
        const cur = {
          x: from.x + (target.x - from.x) * ease,
          y: from.y + (target.y - from.y) * ease,
        }
        if (t < 1) {
          applyOffsetDom(cur, false)
          glideRafRef.current = requestAnimationFrame(step)
        } else {
          glideRafRef.current = 0
          applyOffsetDom(target, true)
        }
      }
      glideRafRef.current = requestAnimationFrame(step)
    },
    [applyOffsetDom, cancelGlide, reducedMotion],
  )

  const onEmitterPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if (event.target instanceof Element && event.target.closest('button, input, label, a')) return
    cancelGlide()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStartRef.current = {
      px: event.clientX,
      py: event.clientY,
      ox: offsetRef.current.x,
      oy: offsetRef.current.y,
    }
  }

  const onEmitterPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    applyOffsetDom(
      {
        x: start.ox + (event.clientX - start.px),
        y: start.oy + (event.clientY - start.py),
      },
      false,
    )
  }

  const onEmitterPointerUp = () => {
    if (!dragStartRef.current) return
    dragStartRef.current = null
    applyOffsetDom(offsetRef.current, true)
  }

  const onEmitterKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement) {
      return
    }
    const step = event.shiftKey ? 72 : 28
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      cancelGlide()
      applyOffsetDom({ x: offsetRef.current.x - step, y: offsetRef.current.y }, true)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      cancelGlide()
      applyOffsetDom({ x: offsetRef.current.x + step, y: offsetRef.current.y }, true)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      cancelGlide()
      applyOffsetDom({ x: offsetRef.current.x, y: offsetRef.current.y - step }, true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      cancelGlide()
      applyOffsetDom({ x: offsetRef.current.x, y: offsetRef.current.y + step }, true)
    } else if (event.key === 'Home' || event.key === '0') {
      event.preventDefault()
      snapPose('center')
    }
  }

  const specimen = BOUNCE_SPECIMENS.find((s) => s.id === specimenId) ?? BOUNCE_SPECIMENS[0]!
  const painting = specimen.kind === 'painting' ? specimen : null
  const synthHue = SYNTH_HUES.find((h) => h.id === synthHueId) ?? SYNTH_HUES[0]!

  const emitterContent = (
    <BounceEmitterSpecimen
      specimen={specimen}
      synthHue={synthHue}
      synthNote={synthNote}
      onSelectSynthHue={setSynthHueId}
      onChangeSynthNote={setSynthNote}
      onImageLoad={emitterTex.refresh}
    />
  )

  return (
    <div className="frontier-bench">
      <div ref={emitterTex.dockRef} style={{ display: 'contents', pointerEvents: 'none' }} />
      {emitterTex.portal(
        <div
          className={`fb-emitter-card${painting ? ' fb-emitter-card--painting' : ''}`}
          style={
            painting
              ? { width: `${emitterDims[0]}px`, height: `${emitterDims[1]}px`, aspectRatio: String(painting.aspect) }
              : { width: `${emitterDims[0]}px`, height: `${emitterDims[1]}px` }
          }
        >
          {emitterContent}
        </div>,
      )}
      <div ref={stageRef} className="frontier-stage-wrap fb-stage">
        <div className="fb-desktop-grid">
          <div ref={navSlotRef} className="fb-slot-nav">
            <BouncePaneSurface
              canvasId={CANVAS_ID}
              inScene={supported}
              size={navSize}
              cornerRadius={18}
              materialFactory={bounceDriver.factory}
              stageElRef={stageRef}
              slotElRef={navSlotRef}
              emitterElRef={emitterWrapRef}
              emitterReady={emitterTex.ready}
              tuningRef={tuningRef}
            >
              <BounceNavSidebar
                supported={supported}
                size={navSize}
                activeFolder={activeFolder}
                onSelectFolder={(folderId, linked) => {
                  if (linked) selectSpecimen(linked, folderId)
                  else setActiveFolder(folderId)
                }}
              />
            </BouncePaneSurface>
          </div>

          <div ref={topSlotRef} className="fb-slot-top">
            <BouncePaneSurface
              canvasId={CANVAS_ID}
              inScene={supported}
              size={topSize}
              cornerRadius={14}
              materialFactory={bounceDriver.factory}
              stageElRef={stageRef}
              slotElRef={topSlotRef}
              emitterElRef={emitterWrapRef}
              emitterReady={emitterTex.ready}
              tuningRef={tuningRef}
            >
              <BounceTopToolbar
                supported={supported}
                size={topSize}
                activeFolder={activeFolder}
                finish={finish}
                boosted={boosted}
                onStepSpecimen={stepSpecimen}
                onSelectFinish={setFinish}
                onToggleBoost={() => setBoosted((v) => !v)}
              />
            </BouncePaneSurface>
          </div>

          <div className="fb-center-well">
            <div ref={laneRef} className="fb-emitter-lane">
              <div
                ref={emitterWrapRef}
                tabIndex={0}
                role="group"
                aria-label="Draggable light source. Use arrow keys to move it toward the glass panes, Home or 0 to center it"
                className={`fb-emitter-card${painting ? ' fb-emitter-card--painting' : ''}`}
                style={painting ? { aspectRatio: String(painting.aspect) } : undefined}
                onDoubleClick={() => snapPose('center')}
                onKeyDown={onEmitterKeyDown}
                onPointerDown={onEmitterPointerDown}
                onPointerMove={onEmitterPointerMove}
                onPointerUp={onEmitterPointerUp}
                onLostPointerCapture={onEmitterPointerUp}
              >
                {emitterContent}
              </div>
            </div>

            <BounceFilmstrip activeId={specimenId} onSelect={(id) => selectSpecimen(id)} />
          </div>

          <div ref={inspSlotRef} className="fb-slot-insp">
            <BouncePaneSurface
              canvasId={CANVAS_ID}
              inScene={supported}
              size={inspSize}
              cornerRadius={18}
              materialFactory={bounceDriver.factory}
              stageElRef={stageRef}
              slotElRef={inspSlotRef}
              emitterElRef={emitterWrapRef}
              emitterReady={emitterTex.ready}
              tuningRef={tuningRef}
            >
              <BounceInspectorPane
                supported={supported}
                size={inspSize}
                specimen={specimen}
                finish={finish}
                gaps={gaps}
                emitterDims={emitterDims}
                onPosePreset={snapPose}
                onRefresh={wakeCanvas}
              />
            </BouncePaneSurface>
          </div>
        </div>

        {supported && (
          <div className="frontier-overlay-canvas" style={{ pointerEvents: 'none' }}>
            <SurfaceCanvas
              softwareRendering="allow"
              id={CANVAS_ID}
              frameloop="demand"
              pointerMode="surfaces"
              style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
            />
          </div>
        )}
      </div>
      {supported && (
        <FrontierBounceTweaks
          key={`${finish}:${boosted ? 1 : 0}`}
          tuningRef={tuningRef}
          onChange={wakeCanvas}
        />
      )}
    </div>
  )
}
