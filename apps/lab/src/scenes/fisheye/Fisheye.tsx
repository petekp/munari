// The fisheye scene — a triage queue too dense to read, under a glass lens
// that never stops being DOM.
//
// The law: magnification is locally uniform (fisheyeLaw.ts spreads x by the
// vertical scale). Vertices deform in 2D (`z = 0`) so displaced pixels match
// WebGPU raycasting 1:1 with fake normal lighting in `fisheyeLens.material.gen.ts`.
//
// A mouse opens the lens before it presses. A finger arrives with its press, and
// a lens that opened then would slide another row under it before it lifted. So
// the lens follows a finger once it travels, and a tap brings the lens on release.
// It stays open after that, because the rows are too small to read without it.
//
// A phone has no room for the list, its caption and the bulge, so there the open
// lens stays at the middle of the screen, and a finger scrolls the list through it.
//
// Ownership: `@petepetrash/munari/gpu` (`SurfaceCanvas` + `Surface`) owns capture,
// vertex raycasting, and demand scheduling; this file owns drive state & queue DOM.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  Surface,
  SurfaceCanvas,
  followPress,
  requestGpuFrame,
  type FollowedPress,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import {
  FISHEYE_DEFAULTS,
  fisheyeDisplace,
  fisheyeDisplaceX,
  fisheyeMeshSegments,
  fisheyeScale,
  fisheyeSlope,
  fisheyeSource,
  type FisheyeParams,
} from './fisheyeLaw'
import { fisheyeLensManifest } from '../gpu-studio/materials/fisheyeLens.material.gen'
import { lensAttributes, type LensAttributes } from './fisheyeLensAttributes'
import { NO_LENS, onDevicePixel, startStripDrag, type StripDrag } from './stripDrag'
import { FINGER_TRAVEL_PX } from '../../lib/fingerTravel'
import { PHONE } from '../../lib/phoneWindow'
import { useLatest } from '../../lib/useLatest'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { useReducedMotion } from '../../lib/useReducedMotion'
import './fisheye.css'

const CANVAS_ID = 'munari-fisheye'
const FOV = 42
const ROW_H = 22
const HEADER_H = 36
const PANEL_W = 340
const QUEUE = [
  { id: 'M-101', title: 'Relay drops the hover twin after a scroll', tag: 'bug' },
  { id: 'M-102', title: 'Idle surfaces still schedule a paint tick', tag: 'perf' },
  { id: 'M-103', title: 'Document the premultiplied alpha rule', tag: 'docs' },
  { id: 'M-104', title: 'Crossing stalls when the source remounts', tag: 'bug' },
  { id: 'M-105', title: 'FrameSurface leaks its capture canvas', tag: 'bug' },
  { id: 'M-106', title: 'Pointer relay misses the first pointerdown', tag: 'bug' },
  { id: 'M-107', title: 'Ship a minimal quickstart for the README', tag: 'docs' },
  { id: 'M-108', title: 'Texture uploads block the main thread', tag: 'perf' },
  { id: 'M-109', title: 'Focus ring survives a webgl round-trip', tag: 'bug' },
  { id: 'M-110', title: 'Chrome measurement re-runs on every frame', tag: 'perf' },
  { id: 'M-111', title: 'Expose the paint ledger to instruments', tag: 'api' },
  { id: 'M-112', title: 'Handoff flashes white on slow captures', tag: 'bug' },
  { id: 'M-113', title: 'Relay coordinates drift under page zoom', tag: 'bug' },
  { id: 'M-114', title: 'Add a driveable crossing to the kernel', tag: 'api' },
  { id: 'M-115', title: 'Settle timing ignores reduced motion', tag: 'bug' },
  { id: 'M-116', title: 'Batch anchor rect reads per commit', tag: 'perf' },
  { id: 'M-117', title: 'Spell out the twin-hover authoring rule', tag: 'docs' },
  { id: 'M-118', title: 'Parked copy keeps stale selection paint', tag: 'bug' },
  { id: 'M-119', title: 'Let consumers pin the capture resolution', tag: 'api' },
  { id: 'M-120', title: 'Idle-zero gate flakes on hosted runners', tag: 'bug' },
  { id: 'M-121', title: 'Cache the radius mask between chromes', tag: 'perf' },
  { id: 'M-122', title: 'Relay swallows dblclick on lifted rows', tag: 'bug' },
  { id: 'M-123', title: 'Describe the lift lifecycle end to end', tag: 'docs' },
  { id: 'M-124', title: 'Wobble spring overshoots at low fps', tag: 'bug' },
  { id: 'M-125', title: 'Trim the advanced entry re-exports', tag: 'api' },
  { id: 'M-126', title: 'Landing pose lags the film by a frame', tag: 'bug' },
  { id: 'M-127', title: 'Profile the deform loop at 10k vertices', tag: 'perf' },
  { id: 'M-128', title: 'Relay should surface its drop reasons', tag: 'api' },
]
const PANEL_H = HEADER_H + QUEUE.length * ROW_H
const GRACE = 32
const TAU_MS = 90

// ── on a phone ─────

/** The panel without its issue numbers and tags. */
const PHONE_PANEL_W = 212
/** At 1.8 a row under the glass is 40 px tall and its title 17 px. */
const PHONE_LENS: FisheyeParams = { radius: 130, amplitude: 1.8 }
/** Screen left beside the panel where the lens is widest, both sides together. */
const PHONE_MARGIN_PX = 8
/** iOS scrolls on like this: 0.998 of the speed is left after each ms. */
const COAST_MS = 500

/** The lens for a list `width` px wide. On a narrow phone it grows less, so the whole row stays on the screen. */
const phoneLens = (width: number): FisheyeParams => ({
  ...PHONE_LENS,
  amplitude: Math.max(1.2, Math.min(PHONE_LENS.amplitude, (width - PHONE_MARGIN_PX) / PHONE_PANEL_W)),
})

/** The filter field, or the middle of the row at content y. */
function stopFor(y: number): number {
  if (y < HEADER_H) return HEADER_H / 2
  const row = Math.min(QUEUE.length - 1, Math.floor((y - HEADER_H) / ROW_H))
  return HEADER_H + (row + 0.5) * ROW_H
}

function matchesQuery(entry: (typeof QUEUE)[number], query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return `${entry.id} ${entry.title} ${entry.tag}`.toLowerCase().includes(q)
}

const WHOLE_PAGE: CSSProperties = { width: '100%', minHeight: '100vh' }
/** The canvas ends where the caption does, so the list scrolls out of sight there. */
const BESIDE_CAPTION: CSSProperties = { flex: 1, minWidth: 0, minHeight: 0 }

interface FisheyeDrive {
  lens: FisheyeParams
  focus: number
  amp: number
  ampTarget: number
  locked: boolean
}

export interface FisheyeClickRecord {
  row: number
  instance: string
  t: number
}

export interface FisheyeActRecord {
  row: number
  instance: string
  t: number
}

interface ProbePoint {
  x: number
  y: number
  flatX: number
  flatY: number
}

export interface FisheyeProbeApi {
  ready: boolean
  clicks: FisheyeClickRecord[]
  acts: FisheyeActRecord[]
  state(): {
    focus: number
    amp: number
    ampTarget: number
    locked: boolean
    presented: string | null
  }
  lock(focus: number, amp: number): void
  unlock(): void
  rowScreenCenter(i: number): ProbePoint | null
  actPoint(i: number): ProbePoint | null
  filterPoint(): ProbePoint | null
  filter(): { value: string; matches: number }
  sourceRowAtScreenY(y: number): number | null
  hoverRow(): number | null
}

function Queue({
  query,
  done,
  selected,
  carrying,
  width,
  onQuery,
  onRow,
  onDone,
}: {
  query: string
  done: ReadonlySet<number>
  selected: number | null
  carrying: boolean
  width: number
  onQuery: (value: string) => void
  onRow: (row: number, instance: string) => void
  onDone: (row: number, instance: string) => void
}) {
  return (
    <div className="fisheye-panel" data-carrying={carrying || undefined} style={{ width, height: PANEL_H }}>
      <div className="fisheye-head" style={{ height: HEADER_H }}>
        <input
          className="fisheye-filter"
          type="text"
          value={query}
          placeholder="filter the queue"
          onChange={(e) => onQuery(e.target.value)}
        />
        <span className="fisheye-count">
          {QUEUE.filter((entry) => matchesQuery(entry, query)).length}/{QUEUE.length}
        </span>
      </div>
      {QUEUE.map((entry, i) => (
        <div
          key={entry.id}
          className="fisheye-row"
          data-row={i}
          data-dim={!matchesQuery(entry, query) || undefined}
          data-selected={selected === i || undefined}
          data-done={done.has(i) || undefined}
          style={{ height: ROW_H }}
          onClick={(e) => onRow(i, e.nativeEvent.isTrusted ? 'page' : 'source')}
        >
          <span className="fisheye-num">{entry.id}</span>
          <span className="fisheye-title">{entry.title}</span>
          <span className="fisheye-tag" data-tag={entry.tag}>
            {entry.tag}
          </span>
          <button
            type="button"
            className="fisheye-act"
            data-act={i}
            aria-label={`mark ${entry.id} done`}
            onClick={(e) => {
              e.stopPropagation()
              onDone(i, e.nativeEvent.isTrusted ? 'page' : 'source')
            }}
          >
            ✓
          </button>
        </div>
      ))}
    </div>
  )
}

export function FisheyeApp() {
  const isPhone = useMediaQuery(PHONE)
  const panelW = isPhone ? PHONE_PANEL_W : PANEL_W
  const reducedMotion = useLatest(useReducedMotion())
  const panelWRef = useLatest(panelW)
  const pageRef = useRef<HTMLDivElement>(null)
  const strip = useRef<StripDrag | null>(null)
  const [query, setQuery] = useState('')
  const [done, setDone] = useState<ReadonlySet<number>>(new Set())
  const [selected, setSelected] = useState<number | null>(null)
  const [carrying, setCarrying] = useState(false)
  const holderRef = useRef<HTMLDivElement>(null)
  const drive = useRef<FisheyeDrive>({
    lens: FISHEYE_DEFAULTS,
    focus: PANEL_H / 2,
    amp: 1,
    ampTarget: 1,
    locked: false,
  })
  const clicks = useRef<FisheyeClickRecord[]>([])
  const acts = useRef<FisheyeActRecord[]>([])
  const presRef = useRef<SurfacePresentation>('page')
  const lensRef = useRef<LensAttributes | null>(null)

  useLayoutEffect(() => {
    const holder = holderRef.current
    const page = pageRef.current
    const d = drive.current
    if (!isPhone || !holder || !page) return
    const standAt = (focus: number) => {
      d.focus = focus
      holder.style.transform = `translateY(${onDevicePixel(PANEL_H / 2 - focus)}px)`
      requestGpuFrame(CANVAS_ID)
    }
    const fit = () => {
      d.lens = phoneLens(page.clientWidth)
      d.amp = d.ampTarget = d.lens.amplitude
      requestGpuFrame(CANVAS_ID)
    }
    fit()
    standAt(stopFor(d.focus))
    const resized = new ResizeObserver(fit)
    resized.observe(page)
    const scroll = startStripDrag(d.focus, {
      axis: 'y',
      ends: [stopFor(0), stopFor(PANEL_H)],
      slopPx: FINGER_TRAVEL_PX,
      coastMs: COAST_MS,
      lens: () => (presRef.current === 'page' ? NO_LENS : d.lens),
      reducedMotion: () => reducedMotion.current,
      glassAt: () => holder.getBoundingClientRect().top + d.focus,
      takes: (target) => target instanceof HTMLCanvasElement || page.contains(target),
      onMove: standAt,
      onCarry: setCarrying,
      onTap: (content) => scroll.glideTo(stopFor(content)),
    })
    strip.current = scroll
    return () => {
      strip.current = null
      scroll.end()
      resized.disconnect()
      holder.style.removeProperty('transform')
      d.lens = FISHEYE_DEFAULTS
      d.ampTarget = 1
      requestGpuFrame(CANVAS_ID)
    }
  }, [isPhone, reducedMotion])

  useEffect(() => {
    if (isPhone) return
    let finger: FollowedPress | null = null
    const standAt = (e: PointerEvent) => {
      const d = drive.current
      if (d.locked) return
      const r = holderRef.current?.getBoundingClientRect()
      if (!r) return
      const inside =
        e.clientX >= r.left - GRACE &&
        e.clientX <= r.right + GRACE &&
        e.clientY >= r.top - GRACE &&
        e.clientY <= r.bottom + GRACE
      d.focus = e.clientY - r.top
      d.ampTarget = inside ? FISHEYE_DEFAULTS.amplitude : 1
      if (inside || d.amp !== 1) requestGpuFrame(CANVAS_ID)
    }
    const move = (e: PointerEvent) => {
      if (e.isTrusted && e.pointerType !== 'touch') standAt(e)
    }
    const down = (start: PointerEvent) => {
      if (!start.isTrusted || start.pointerType !== 'touch' || !start.isPrimary) return
      let travels = false
      finger = followPress(start, {
        move(e) {
          travels ||= Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) >= FINGER_TRAVEL_PX
          if (!travels) return
          setCarrying(true)
          standAt(e)
        },
        end(release) {
          finger = null
          setCarrying(false)
          if (release) standAt(release)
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

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const panelRect = () => holderRef.current?.getBoundingClientRect() ?? null
    const toScreen = (cx: number, cy: number): ProbePoint | null => {
      const r = panelRect()
      if (!r) return null
      const d = drive.current
      return {
        x: r.left + fisheyeDisplaceX(cx, cy, panelWRef.current / 2, d.focus, d.amp, d.lens),
        y: r.top + fisheyeDisplace(cy, d.focus, d.amp, d.lens),
        flatX: r.left + cx,
        flatY: r.top + cy,
      }
    }
    const parkedPoint = (selector: string): { cx: number; cy: number } | null => {
      const panel = document.querySelector('.fisheye-panel')
      const el = panel?.querySelector(selector)
      if (!panel || !el) return null
      const pr = panel.getBoundingClientRect()
      const er = el.getBoundingClientRect()
      return { cx: er.left + er.width / 2 - pr.left, cy: er.top + er.height / 2 - pr.top }
    }
    const probe: FisheyeProbeApi = {
      ready: true,
      clicks: clicks.current,
      acts: acts.current,
      state: () => ({
        focus: drive.current.focus,
        amp: drive.current.amp,
        ampTarget: drive.current.ampTarget,
        locked: drive.current.locked,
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
      rowScreenCenter: (i) => {
        if (i < 0 || i >= QUEUE.length) return null
        return toScreen(panelWRef.current / 2, HEADER_H + (i + 0.5) * ROW_H)
      },
      actPoint: (i) => {
        const p = parkedPoint(`[data-act="${i}"]`)
        return p ? toScreen(p.cx, p.cy) : null
      },
      filterPoint: () => {
        const p = parkedPoint('.fisheye-filter')
        return p ? toScreen(p.cx, p.cy) : null
      },
      filter: () => {
        const input = document.querySelector('.fisheye-panel .fisheye-filter')
        const value = input instanceof HTMLInputElement ? input.value : ''
        return { value, matches: QUEUE.filter((e) => matchesQuery(e, value)).length }
      },
      sourceRowAtScreenY: (y) => {
        const r = panelRect()
        if (!r) return null
        const d = drive.current
        const source = fisheyeSource(y - r.top, d.focus, d.amp, d.lens)
        const row = Math.floor((source - HEADER_H) / ROW_H)
        return row >= 0 && row < QUEUE.length ? row : null
      },
      hoverRow: () => {
        const hovered = document.querySelector('.fisheye-panel [data-row][data-hover]')
        const row = hovered?.getAttribute('data-row')
        return row === null || row === undefined ? null : Number(row)
      },
    }
    window.__fisheye = probe
    return () => {
      delete window.__fisheye
    }
  }, [panelWRef])

  const onFrame = useCallback((ctx: SurfaceFrameContext) => {
    const d = drive.current
    if (!d.locked) {
      d.amp += (d.ampTarget - d.amp) * (1 - Math.exp(-ctx.dtMs / TAU_MS))
      if (Math.abs(d.amp - d.ampTarget) < 1e-3) d.amp = d.ampTarget
    }

    const { slopes, lenses } = lensAttributes(lensRef, ctx.geometry.vertexCount)

    const P = d.lens
    // deform() visits a row's vertices in turn, so the terms that depend
    // on the row alone are computed once per row.
    let rowY = Number.NaN
    let rowSlope = 0
    let rowLens = 0
    let rowWy = 0
    ctx.deform((domX, domY, i) => {
      if (domY !== rowY) {
        rowY = domY
        rowSlope = fisheyeSlope(domY, d.focus, d.amp, P)
        rowLens = (fisheyeScale(domY, d.focus, d.amp, P) - 1) / (P.amplitude - 1)
        rowWy = fisheyeDisplace(domY, d.focus, d.amp, P)
      }
      slopes[i] = rowSlope
      lenses[i] = rowLens
      const wx = fisheyeDisplaceX(domX, domY, panelW / 2, d.focus, d.amp, P)
      return { x: wx, y: rowWy, z: 0 }
    })
    ctx.setExtraAttribute(0, slopes)
    ctx.setExtraAttribute(1, lenses)
    return !d.locked && Math.abs(d.amp - d.ampTarget) >= 1e-3
  }, [panelW])

  const onRow = (row: number, instance: string) => {
    if (strip.current?.lastPressMoved()) return
    clicks.current.push({ row, instance, t: performance.now() })
    setSelected((prev) => (prev === row ? null : row))
  }
  const onDone = (row: number, instance: string) => {
    if (strip.current?.lastPressMoved()) return
    acts.current.push({ row, instance, t: performance.now() })
    setDone((prev) => {
      const next = new Set(prev)
      if (next.has(row)) next.delete(row)
      else next.add(row)
      return next
    })
  }

  const caption = (
    <div className="fisheye-caption">
      <h2>fisheye</h2>
      {isPhone ? (
        <p>Scroll the queue through the glass. Tap a row you can read.</p>
      ) : (
        <p>
          A 28-row queue set too small to read, under a glass lens that magnifies text evenly, so
          letters never stretch. Every row stays live HTML: filter it, mark rows done, click
          through the bulge. The lens bends the mesh, so a click lands on the row you see.
        </p>
      )}
    </div>
  )

  return (
    <div className="fisheye-app">
      {isPhone && caption}
      <SurfaceCanvas
        softwareRendering="allow"
        id={CANVAS_ID}
        frameloop="demand"
        pointerMode="surfaces"
        fov={FOV}
        style={isPhone ? BESIDE_CAPTION : WHOLE_PAGE}
      >
        <div ref={pageRef} className="fisheye-page">
          <div className="fisheye-stage">
            {!isPhone && caption}
            <div ref={holderRef} className="fisheye-holder">
              <Surface
                canvasId={CANVAS_ID}
                inScene
                size={[panelW, PANEL_H]}
                resolution={2 * FISHEYE_DEFAULTS.amplitude}
                segments={fisheyeMeshSegments(panelW, PANEL_H, isPhone ? PHONE_LENS : FISHEYE_DEFAULTS)}
                material={fisheyeLensManifest}
                onFrame={onFrame}
                onPresentationChange={(p) => {
                  presRef.current = p
                }}
              >
                <Queue
                  query={query}
                  done={done}
                  selected={selected}
                  carrying={carrying}
                  width={panelW}
                  onQuery={setQuery}
                  onRow={onRow}
                  onDone={onDone}
                />
              </Surface>
            </div>
          </div>
        </div>
      </SurfaceCanvas>
    </div>
  )
}
