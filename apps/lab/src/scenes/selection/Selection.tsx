// Selection — the chosen words, as a bead of glass (`@petepetrash/munari/gpu`).
//
// The visible paragraph stays native HTML with transparent `::selection` while
// an ElementSurface draws a kept copy of it in place and paints the welded
// liquid-glass lens, Snell dispersion, frost, cast shadow, and caustic gleam
// over it in one pass. The canvas wraps the prose, so the two scroll together.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ElementSurface,
  SurfaceCanvas,
  requestGpuFrame,
  supportsCapture,
  type SurfaceFrameContext,
} from '@petepetrash/munari/gpu'
import { showChrome } from '../../bareMode'
import { selectionBeadManifest, type SelectionBeadUniforms } from './selectionBead.material.gen'
import { selectionTuning } from './selectionTuning'
import { SelectionTweaks } from './selectionTweaks'
import './selection.css'

const CANVAS_ID = 'selection'
const MAX_RECTS = 8
const PROSE = [
  'Anyone who uses a properly designed object feels the presence of an artist who has worked for him, bettering his living conditions and encouraging him to develop his taste and sense of beauty.',
  'The designer of today re-establishes the long-lost contact between art and the public, between living people and art as a living thing. Instead of pictures for the drawing-room, electric gadgets for the kitchen. There should be no such thing as art divorced from life.',
]

type Vec4 = readonly [number, number, number, number]
const ZERO_RECT: Vec4 = [0, 0, 0, 0]

interface BeadState {
  rects: Vec4[]
  count: number
  len: number
  cx: number
  cy: number
  lightX: number
  lightY: number
  on: number
  target: number
}

function slotRect(rects: readonly Vec4[], index: number, [ox, oy]: readonly [number, number]): Vec4 {
  const rect = rects[index]
  return rect ? [rect[0] + ox, rect[1] + oy, rect[2], rect[3]] : ZERO_RECT
}

export function SelectionApp() {
  const [supported] = useState(() => supportsCapture())
  const live = useRef<HTMLDivElement | null>(null)
  const [proseEl, setProseEl] = useState<HTMLDivElement | null>(null)
  const attachProse = useCallback((el: HTMLDivElement | null) => {
    live.current = el
    setProseEl(el)
  }, [])
  const activeRef = useRef(false)
  const finishingRef = useRef(false)
  const [active, setActive] = useState(false)
  const bead = useRef<BeadState>({
    rects: Array.from({ length: MAX_RECTS }, () => ZERO_RECT),
    count: 0,
    len: 0,
    cx: 0,
    cy: 0,
    lightX: 0,
    lightY: 0,
    on: 0,
    target: 0,
  })

  useEffect(() => {
    const read = () => {
      const b = bead.current
      const sel = document.getSelection()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        b.target = 0
        requestGpuFrame(CANVAS_ID)
        return
      }
      const range = sel.getRangeAt(0)
      const el2 = live.current
      if (!el2 || !el2.contains(range.commonAncestorContainer)) {
        b.target = 0
        requestGpuFrame(CANVAS_ID)
        return
      }
      const host = el2.getBoundingClientRect()
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1)
      if (rects.length === 0) {
        b.target = 0
        requestGpuFrame(CANVAS_ID)
        return
      }
      const n = Math.min(rects.length, MAX_RECTS)
      let area = 0
      let cx = 0
      let cy = 0
      let prevRawBot = -1e9
      let prevBot = 0
      for (let i = 0; i < n; i++) {
        const r = rects[i]
        const rawTop = r.top - host.top
        const rawBot = rawTop + r.height
        const top = rawTop - prevRawBot < 1 ? prevBot : rawTop - 2
        const nextTop = i + 1 < n ? rects[i + 1].top - host.top : 1e9
        const bot = nextTop - rawBot < 1 ? rawBot : rawBot + 2
        const w = r.width + 4
        const h = bot - top
        const x = r.left - host.left - 2
        b.rects[i] = [x, top, w, h]
        prevRawBot = rawBot
        prevBot = bot
        const a = w * h
        area += a
        cx += (x + w / 2) * a
        cy += (top + h / 2) * a
      }
      b.count = n
      b.len = Math.sqrt(area)
      b.cx = cx / Math.max(area, 1)
      b.cy = cy / Math.max(area, 1)
      b.target = 1
      finishingRef.current = false
      if (!activeRef.current) {
        activeRef.current = true
        setActive(true)
      }
      requestGpuFrame(CANVAS_ID)
    }
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [])

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const el = live.current
      if (!el) return
      const r = el.getBoundingClientRect()
      bead.current.lightX = e.clientX - r.left
      bead.current.lightY = e.clientY - r.top
      if (activeRef.current || bead.current.target > 0) {
        requestGpuFrame(CANVAS_ID)
      }
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => window.removeEventListener('pointermove', move)
  }, [])

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext<SelectionBeadUniforms>) => {
      if (ctx.phase === 'page') return false
      const b = bead.current
      if (ctx.presentation === 'scene') {
        const k = 1 - Math.exp(-(ctx.dtMs * 0.001) / 0.055)
        b.on += (b.target - b.on) * k
        if (Math.abs(b.target - b.on) <= 1e-4) b.on = b.target
      }

      const k2 = selectionTuning
      const weldK = Math.min(k2.weld / Math.max(k2.weldFull, 1e-3), 1)
      const areaK = Math.min(b.len / Math.max(k2.bodyPx, 1), 1)
      const bodyK = 1 - weldK * (1 - areaK)
      const dx = b.cx - b.lightX
      const dy = b.cy - b.lightY
      const dl = Math.hypot(dx, dy) || 1
      const mag = Math.min((dl / Math.max(k2.lightZ, 1)) * k2.height, 3 * k2.height)
      const offX = (k2.shadowX * (1 - k2.follow) + (dx / dl) * mag * k2.follow) * bodyK
      const offY = (k2.shadowY * (1 - k2.follow) + (dy / dl) * mag * k2.follow) * bodyK
      const az = (k2.lightAz * Math.PI) / 180
      const el = (k2.lightEl * Math.PI) / 180
      // Selection rects are measured from the prose. The plane is the prose's
      // footprint on the device grid, which starts up to a device pixel above
      // and left of it (decisions.md #124).
      const prose = live.current?.getBoundingClientRect()
      const origin = prose && ctx.pageRect ? [prose.left - ctx.pageRect.left, prose.top - ctx.pageRect.top] as const : [0, 0] as const

      ctx.setUniforms({
        rect0: slotRect(b.rects, 0, origin),
        rect1: slotRect(b.rects, 1, origin),
        rect2: slotRect(b.rects, 2, origin),
        rect3: slotRect(b.rects, 3, origin),
        rect4: slotRect(b.rects, 4, origin),
        rect5: slotRect(b.rects, 5, origin),
        rect6: slotRect(b.rects, 6, origin),
        rect7: slotRect(b.rects, 7, origin),
        sizeShadow: [ctx.size[0], ctx.size[1], offX, offY],
        lightDirFollow: [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), k2.follow],
        lightPosCount: [b.lightX + origin[0], b.lightY + origin[1], k2.lightZ, b.count],
        shape: [b.on, k2.corner, k2.edge, k2.height],
        opticsA: [k2.weld, k2.caustic, k2.magnify, k2.refract * bodyK],
        opticsB: [k2.ior, k2.disperse, k2.frost, k2.shadowSoft],
        shadeA: [k2.shadowAlpha, k2.tintGain, k2.reflect, k2.depth],
        shadeB: [k2.spec, k2.specPow, k2.specOpacity, k2.sheen],
        shadeC: [k2.sheenPow, k2.sheenOpacity, k2.rim, k2.rimPow],
        tint: [0.2016, 0.5271, 1.0, 0],
      })

      if (b.target === 0 && b.on <= 1e-3) {
        b.on = 0
        if (!finishingRef.current && activeRef.current) {
          finishingRef.current = true
          activeRef.current = false
          queueMicrotask(() => setActive(false))
        }
        return false
      }
      return Math.abs(b.target - b.on) > 1e-4
    },
    [],
  )

  const prose = (
    <div className="sel-prose-holder">
      <div ref={attachProse} className="sel-prose">
        <h2>Design as Art</h2>
        {PROSE.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </div>
  )

  return (
    <div className="sel-app">
      <div className="sel-page">
        {supported ? (
          <SurfaceCanvas softwareRendering="allow" id={CANVAS_ID} pointerMode="surfaces" frameloop="demand">
            {prose}
          </SurfaceCanvas>
        ) : prose}
        {supported && (
          <ElementSurface
            canvasId={CANVAS_ID}
            element={proseEl}
            exclusive={false}
            inScene={active}
            resolution={4}
            material={selectionBeadManifest}
            onFrame={onFrame}
          />
        )}
        {showChrome && <SelectionTweaks onChange={() => requestGpuFrame(CANVAS_ID)} />}
      </div>
    </div>
  )
}
