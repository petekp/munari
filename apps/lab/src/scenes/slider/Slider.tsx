// The slider scene — a trim track scrubbed under traveling glass.
//
// The pragmatic claim: a 500px track over 5,000ms sets its tick labels at 7px —
// unreadable flat. Hovering, the lens follows the cursor; holding the thumb, it
// rides the thumb so the magnified ruler travels with the scrub 1:1. A finger
// opens the lens where it presses, and the lens closes when it lifts. The thumb
// is then drawn at its own place whenever a finger comes to press it.
//
// The track is wider than a phone, so there the lens and the thumb stay at the
// middle of the screen, and a finger drags the ruler under them. The ruler, the
// fill and the thumb are three Surfaces then, so a drag moves drawn pixels and
// captures nothing again.
//
// Ownership: `@petepetrash/munari/gpu` (`SurfaceCanvas` + `Surface`) owns capture,
// displaced vertex raycasting, and demand scheduling; `sliderLens.material.gen.ts`
// shades the lens; this file owns drive state and the trim track DOM.

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import {
  Surface,
  SurfaceCanvas,
  followPress,
  requestGpuFrame,
  type FollowedPress,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { PHONE } from '../../lib/phoneWindow'
import { useLatest } from '../../lib/useLatest'
import { useMediaQuery } from '../../lib/useMediaQuery'
import {
  FISHEYE_DEFAULTS,
  fisheyeDisplace,
  fisheyeMeshSegments,
  fisheyeScale,
  fisheyeSlope,
} from '../fisheye/fisheyeLaw'
import { sliderLensManifest } from './sliderLens.material.gen'
import { lensAttributes, type LensAttributes } from '../fisheye/fisheyeLensAttributes'
import { NO_LENS, onDevicePixel, startStripDrag } from '../fisheye/stripDrag'
import './slider.css'

const CANVAS_ID = 'munari-slider'
const FOV = 42
const PANEL_W = 560
const PANEL_H = 84
const MID = PANEL_H / 2
const TRACK_X0 = 30
const TRACK_LEN = 500
const RANGE_MS = 5000
const MS_PER_PX = RANGE_MS / TRACK_LEN
const MINOR_PX = 5
const MAJOR_EVERY = 10
const THUMB_W = 14
const START_MS = 2600
const GRACE = 32
const TAU_MS = 90
const FILL_H = 4
/** The thumb's Surface on a phone: the thumb, its shadow and the finger's room around it. */
const THUMB_BOX: readonly [number, number] = [30, 40]
/** A trim point wants a short coast: a 1,000 px/s flick runs on by half a second of the range. */
const COAST_MS = 100

const contentXForMs = (ms: number) => TRACK_X0 + ms / MS_PER_PX
const msForContentX = (x: number) => (x - TRACK_X0) * MS_PER_PX

interface SliderDrive {
  focus: number
  amp: number
  ampTarget: number
  locked: boolean
  grabbed: boolean
}

interface ProbePoint {
  x: number
  y: number
  flatX: number
  flatY: number
}

export interface SliderProbeApi {
  ready: boolean
  state(): {
    value: number
    focus: number
    amp: number
    ampTarget: number
    locked: boolean
    grabbed: boolean
    presented: string | null
  }
  lock(focus: number, amp: number): void
  unlock(): void
  thumbPoint(): ProbePoint | null
}

const TICKS = Array.from({ length: TRACK_LEN / MINOR_PX + 1 }, (_, i) => {
  const major = i % MAJOR_EVERY === 0
  const ms = i * MINOR_PX * MS_PER_PX
  return { x: TRACK_X0 + i * MINOR_PX, major, label: major ? `${(ms / 1000).toFixed(1)}s` : undefined }
})

/** The track's panel. `children` lie on the rail, under the ticks. */
const Ruler = memo(function Ruler({ children, thumb }: { children?: ReactNode; thumb?: ReactNode }) {
  return (
    <div className="lslider-panel" style={{ width: PANEL_W, height: PANEL_H }}>
      <div className="lslider-rail" style={{ left: TRACK_X0, width: TRACK_LEN }} />
      {children}
      {TICKS.map((t) => (
        <span key={t.x} className="lslider-tick" data-major={t.major || undefined} style={{ left: t.x }} />
      ))}
      {TICKS
        .filter((t) => t.label)
        .map((t) => (
          <span key={t.x} className="lslider-label" style={{ left: t.x }}>
            {t.label}
          </span>
        ))}
      {thumb}
    </div>
  )
})

function Thumb({ x, onGrab }: { x: number; onGrab?: (event: ReactPointerEvent) => void }) {
  return (
    <button
      type="button"
      className="lslider-thumb"
      aria-label="trim point"
      style={{ left: x, width: THUMB_W }}
      onPointerDown={onGrab}
    />
  )
}

/** The whole track in one Surface, for a screen it fits on. */
function Track({ value, onGrab }: { value: number; onGrab: (event: ReactPointerEvent) => void }) {
  const thumbX = contentXForMs(value)
  return (
    <Ruler thumb={<Thumb x={thumbX} onGrab={onGrab} />}>
      <div className="lslider-fill" style={{ left: TRACK_X0, width: Math.max(0, thumbX - TRACK_X0) }} />
    </Ruler>
  )
}

export interface SliderColumnCache {
  readonly cols: Map<number, { slope: number; lens: number; wx: number; scale: number }>
}

/** Pure vertex evaluator shared by Slider's column-hoisted deformation and its parity test. */
export function computeSliderPieceVertex(
  cache: SliderColumnCache,
  domX: number,
  domY: number,
  x0: number,
  top: number,
  focus: number,
  amp: number,
  endsAtThumb: boolean,
) {
  const P = FISHEYE_DEFAULTS
  let col = cache.cols.get(domX)
  if (!col) {
    const x = endsAtThumb ? Math.min(domX + x0, focus) : domX + x0
    const scale = fisheyeScale(x, focus, amp, P)
    // The lens runs along x here and along y in the fisheye scene, so the shader's slope has the opposite sign.
    col = {
      slope: -fisheyeSlope(x, focus, amp, P),
      lens: (scale - 1) / (P.amplitude - 1),
      wx: fisheyeDisplace(x, focus, amp, P) - x0,
      scale,
    }
    cache.cols.set(domX, col)
  }
  return { slope: col.slope, lens: col.lens, x: col.wx, y: MID + (domY + top - MID) * col.scale - top }
}

/**
 * One Surface under the lens. Every piece bends by where it stands on the track,
 * so pieces that overlap on the track overlap through the glass.
 */
function LensPiece({
  drive,
  size,
  left,
  top = 0,
  endsAtThumb = false,
  renderOrder,
  beforeBend,
  onPresentationChange,
  children,
}: {
  drive: RefObject<SliderDrive>
  size: readonly [number, number]
  /** Where the piece's left edge stands on the track, given the lens's place. */
  left: (focus: number) => number
  top?: number
  /** Draws nothing right of the lens's middle, which is where the thumb is. */
  endsAtThumb?: boolean
  renderOrder?: number
  /** Runs once a frame before the piece bends. True asks for another frame. */
  beforeBend?: (dtMs: number) => boolean
  onPresentationChange?: (presentation: SurfacePresentation) => void
  children: ReactNode
}) {
  const lensRef = useRef<LensAttributes | null>(null)
  const cacheRef = useRef<{
    focus: number
    amp: number
    x0: number
    vertexCount: number
    cols: Map<number, { slope: number; lens: number; wx: number; scale: number }>
  }>({ focus: Number.NaN, amp: Number.NaN, x0: Number.NaN, vertexCount: -1, cols: new Map() })
  const [width, height] = size
  const [across, along] = fisheyeMeshSegments(height, width, FISHEYE_DEFAULTS)

  const onFrame = useCallback((ctx: SurfaceFrameContext) => {
    const wantsFrame = beforeBend?.(ctx.dtMs) ?? false
    const d = drive.current
    const x0 = left(d.focus)
    const cache = cacheRef.current
    if (
      cache.focus === d.focus &&
      cache.amp === d.amp &&
      cache.x0 === x0 &&
      cache.vertexCount === ctx.geometry.vertexCount
    ) {
      return wantsFrame
    }
    cache.focus = d.focus
    cache.amp = d.amp
    cache.x0 = x0
    cache.vertexCount = ctx.geometry.vertexCount
    cache.cols.clear()
    const { slopes, lenses } = lensAttributes(lensRef, ctx.geometry.vertexCount)
    ctx.deform((domX, domY, i) => {
      const v = computeSliderPieceVertex(cache, domX, domY, x0, top, d.focus, d.amp, endsAtThumb)
      slopes[i] = v.slope
      lenses[i] = v.lens
      return { x: v.x, y: v.y, z: 0 }
    })
    ctx.setExtraAttribute(0, slopes)
    ctx.setExtraAttribute(1, lenses)
    return wantsFrame
  }, [beforeBend, drive, endsAtThumb, left, top])

  return (
    <Surface
      canvasId={CANVAS_ID}
      inScene
      size={[width, height]}
      resolution={2 * FISHEYE_DEFAULTS.amplitude}
      segments={[along, across]}
      renderOrder={renderOrder}
      material={sliderLensManifest}
      onFrame={onFrame}
      onPresentationChange={onPresentationChange}
    >
      {children}
    </Surface>
  )
}

const RULER_SIZE: readonly [number, number] = [PANEL_W, PANEL_H]
const FILL_SIZE: readonly [number, number] = [TRACK_LEN, FILL_H]
const rulerLeft = () => 0
const fillLeft = () => TRACK_X0
const thumbBoxLeft = (focus: number) => focus - THUMB_BOX[0] / 2

export function SliderApp() {
  const [value, setValue] = useState(START_MS)
  const holderRef = useRef<HTMLDivElement>(null)
  const drive = useRef<SliderDrive>({
    focus: PANEL_W / 2,
    amp: 1,
    ampTarget: 1,
    locked: false,
    grabbed: false,
  })
  const valueRef = useLatest(value)
  const presRef = useRef<SurfacePresentation>('page')
  const isPhone = useMediaQuery(PHONE)
  const press = useRef<FollowedPress | null>(null)
  const pressedAtX = useRef(0)
  useEffect(() => () => press.current?.cancel(), [])

  useLayoutEffect(() => {
    const holder = holderRef.current
    const d = drive.current
    if (!isPhone || !holder) return
    const standAt = (focus: number) => {
      d.focus = focus
      holder.style.setProperty('--focus', `${focus}px`)
      holder.style.setProperty('--slide', `${onDevicePixel(PANEL_W / 2 - focus)}px`)
      requestGpuFrame(CANVAS_ID)
    }
    standAt(contentXForMs(valueRef.current))
    d.amp = d.ampTarget = FISHEYE_DEFAULTS.amplitude
    const strip = startStripDrag(d.focus, {
      axis: 'x',
      ends: [TRACK_X0, TRACK_X0 + TRACK_LEN],
      slopPx: 0,
      coastMs: COAST_MS,
      lens: () => (presRef.current === 'page' ? NO_LENS : FISHEYE_DEFAULTS),
      glassAt: () => holder.getBoundingClientRect().left + d.focus,
      takes: (target) => target instanceof HTMLCanvasElement || holder.contains(target),
      onMove(focus) {
        standAt(focus)
        setValue(msForContentX(focus))
      },
      onCarry(carrying) {
        d.grabbed = carrying
      },
    })
    return () => {
      strip.end()
      holder.style.removeProperty('--focus')
      holder.style.removeProperty('--slide')
      d.grabbed = false
      d.ampTarget = 1
      requestGpuFrame(CANVAS_ID)
    }
  }, [isPhone, valueRef])

  useEffect(() => {
    if (isPhone) return
    let finger: FollowedPress | null = null
    const standAt = (e: PointerEvent) => {
      const d = drive.current
      const r = holderRef.current?.getBoundingClientRect()
      if (!r || d.grabbed || d.locked) return
      const inside =
        e.clientX >= r.left - GRACE &&
        e.clientX <= r.right + GRACE &&
        e.clientY >= r.top - GRACE &&
        e.clientY <= r.bottom + GRACE
      d.focus = e.clientX - r.left
      d.ampTarget = inside ? FISHEYE_DEFAULTS.amplitude : 1
      if (inside || d.amp !== 1) requestGpuFrame(CANVAS_ID)
    }
    const move = (e: PointerEvent) => {
      if (e.isTrusted && e.pointerType !== 'touch') standAt(e)
    }
    const down = (e: PointerEvent) => {
      if (!e.isTrusted) return
      pressedAtX.current = e.clientX
      if (e.pointerType !== 'touch' || !e.isPrimary) return
      standAt(e)
      finger = followPress(e, {
        move: standAt,
        end() {
          finger = null
          drive.current.ampTarget = 1
          requestGpuFrame(CANVAS_ID)
        },
      })
    }
    window.addEventListener('pointermove', move, { capture: true })
    window.addEventListener('pointerdown', down, { capture: true })
    return () => {
      finger?.cancel()
      window.removeEventListener('pointermove', move, { capture: true })
      window.removeEventListener('pointerdown', down, { capture: true })
    }
  }, [isPhone])

  const grab = ({ nativeEvent: start }: ReactPointerEvent) => {
    if (start.button !== 0 || press.current) return
    const d = drive.current
    // The press reached the thumb in the content's own coordinates, so where the
    // hand holds it comes from the window's own report of the same press.
    const msAt = (clientX: number) =>
      (clientX - (holderRef.current?.getBoundingClientRect().left ?? 0) - TRACK_X0) * MS_PER_PX
    const gripOffset = valueRef.current - msAt(pressedAtX.current)
    d.grabbed = true
    d.focus = contentXForMs(valueRef.current)
    d.ampTarget = FISHEYE_DEFAULTS.amplitude
    press.current = followPress(start, {
      move(event) {
        const v = Math.min(RANGE_MS, Math.max(0, msAt(event.clientX) + gripOffset))
        setValue(v)
        d.focus = contentXForMs(v)
        d.ampTarget = FISHEYE_DEFAULTS.amplitude
        requestGpuFrame(CANVAS_ID)
      },
      end() {
        press.current = null
        d.grabbed = false
        requestGpuFrame(CANVAS_ID)
      },
    })
    requestGpuFrame(CANVAS_ID)
  }

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const probe: SliderProbeApi = {
      ready: true,
      state: () => ({
        value: valueRef.current,
        focus: drive.current.focus,
        amp: drive.current.amp,
        ampTarget: drive.current.ampTarget,
        locked: drive.current.locked,
        grabbed: drive.current.grabbed,
        presented: presRef.current,
      }),
      lock: (focus, amp) => {
        const d = drive.current
        d.locked = true
        d.focus = focus
        d.amp = amp
        d.ampTarget = amp
        requestGpuFrame(CANVAS_ID)
      },
      unlock: () => {
        drive.current.locked = false
        requestGpuFrame(CANVAS_ID)
      },
      thumbPoint: () => {
        const r = holderRef.current?.getBoundingClientRect()
        if (!r) return null
        const d = drive.current
        const cx = contentXForMs(valueRef.current)
        return {
          x: r.left + fisheyeDisplace(cx, d.focus, d.amp, FISHEYE_DEFAULTS),
          y: r.top + MID,
          flatX: r.left + cx,
          flatY: r.top + MID,
        }
      },
    }
    window.__slider = probe
    return () => {
      delete window.__slider
    }
  }, [valueRef])

  const openLens = useCallback((dtMs: number) => {
    const d = drive.current
    if (d.locked) return false
    d.amp += (d.ampTarget - d.amp) * (1 - Math.exp(-dtMs / TAU_MS))
    if (Math.abs(d.amp - d.ampTarget) < 1e-3) d.amp = d.ampTarget
    return d.amp !== d.ampTarget
  }, [])

  return (
    <SurfaceCanvas
      softwareRendering="allow"
      id={CANVAS_ID}
      frameloop="demand"
      pointerMode="surfaces"
      fov={FOV}
      style={{ width: '100%', minHeight: '100vh' }}
    >
      <div className="lslider-page">
        <div className="lslider-stage">
          <div className="lslider-caption">
            <h2>slider</h2>
            {isPhone ? (
              <p>
                Drag the ruler. It moves under the glass, so the numbers at the mark are always
                large enough to read.
              </p>
            ) : (
              <p>
                A 5-second range on a 500px track sets its tick labels at 7px — unreadable flat. Hold
                the thumb and the glass rides it: the magnified ruler travels with the scrub, readable
                the whole way, because the magnification is uniform and the lens is anchored at the
                thumb itself.
              </p>
            )}
            <div className="lslider-readout" data-readout>
              {Math.round(value)} ms
            </div>
          </div>
          <div ref={holderRef} className="lslider-holder">
            <LensPiece
              drive={drive}
              size={RULER_SIZE}
              left={rulerLeft}
              beforeBend={openLens}
              onPresentationChange={(p) => {
                presRef.current = p
              }}
            >
              {isPhone ? <Ruler /> : <Track value={value} onGrab={grab} />}
            </LensPiece>
            {isPhone && (
              <>
                <div className="lslider-fill-clip">
                  <LensPiece drive={drive} size={FILL_SIZE} left={fillLeft} top={MID - FILL_H / 2} endsAtThumb renderOrder={1}>
                    <div className="lslider-fill-strip">
                      <div className="lslider-fill" style={{ left: 0, width: TRACK_LEN }} />
                    </div>
                  </LensPiece>
                </div>
                <div className="lslider-thumb-place">
                  <LensPiece drive={drive} size={THUMB_BOX} left={thumbBoxLeft} top={MID - THUMB_BOX[1] / 2} renderOrder={2}>
                    <div className="lslider-thumb-box">
                      <Thumb x={THUMB_BOX[0] / 2} />
                    </div>
                  </LensPiece>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </SurfaceCanvas>
  )
}
