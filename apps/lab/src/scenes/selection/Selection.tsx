// Selection — the chosen words, as a bead of glass (`@petepetrash/munari/gpu`).
//
// The visible paragraph stays native HTML with transparent `::selection` while
// a secondary `exclusive={false}` WebGPU Surface paints the welded liquid-glass
// lens, Snell dispersion, frost, cast shadow, and caustic gleam in one pass.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Surface,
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

function slotRect(rects: readonly Vec4[], index: number): Vec4 {
  return rects[index] ?? ZERO_RECT
}

export function SelectionApp() {
  const [supported] = useState(() => supportsCapture())
  const holder = useRef<HTMLDivElement>(null)
  const live = useRef<HTMLDivElement>(null)
  const poseRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })
  const activeRef = useRef(false)
  const finishingRef = useRef(false)
  const [active, setActive] = useState(false)
  const [size, setSize] = useState<readonly [number, number] | null>(null)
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

  const measureHolder = useCallback(() => {
    const el = holder.current
    if (!el) return
    const r = el.getBoundingClientRect()
    if (r.width <= 0) return
    setSize((cur) => (cur && cur[0] === r.width && cur[1] === r.height ? cur : [r.width, r.height]))
    poseRef.current = {
      x: r.left + r.width / 2 - window.innerWidth / 2,
      y: window.innerHeight / 2 - (r.top + r.height / 2),
    }
  }, [])

  useLayoutEffect(() => {
    void document.fonts.ready.then(measureHolder)
    measureHolder()
    const el = holder.current
    if (!el) return
    const ro = new ResizeObserver(measureHolder)
    ro.observe(el)
    window.addEventListener('resize', measureHolder)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measureHolder)
    }
  }, [measureHolder])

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
      measureHolder()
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
  }, [measureHolder])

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
        const k = 1 - Math.exp(-Math.min(ctx.dtMs * 0.001, 1 / 30) / 0.055)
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

      ctx.setPose({ x: poseRef.current.x, y: poseRef.current.y, z: 0 })
      ctx.setUniforms({
        rect0: slotRect(b.rects, 0),
        rect1: slotRect(b.rects, 1),
        rect2: slotRect(b.rects, 2),
        rect3: slotRect(b.rects, 3),
        rect4: slotRect(b.rects, 4),
        rect5: slotRect(b.rects, 5),
        rect6: slotRect(b.rects, 6),
        rect7: slotRect(b.rects, 7),
        sizeShadow: [ctx.size[0], ctx.size[1], offX, offY],
        lightDirFollow: [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el), k2.follow],
        lightPosCount: [b.lightX, b.lightY, k2.lightZ, b.count],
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
    <div className="sel-prose">
      <h2>Design as Art</h2>
      {PROSE.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  )

  return (
    <div className="sel-app">
      <div className="sel-page">
        <div ref={holder} className="sel-prose-holder">
          <div ref={live}>{prose}</div>
        </div>
        {supported && (
          <SurfaceCanvas
            softwareRendering="allow"
            id={CANVAS_ID}
            pointerMode="surfaces"
            frameloop="demand"
            style={{ position: 'fixed', inset: 0, zIndex: 40, pointerEvents: 'none' }}
          />
        )}
        {supported && size && (
          <Surface
            canvasId={CANVAS_ID}
            exclusive={false}
            inScene={active}
            size={size}
            resolution={4}
            placement="manual"
            pointerEvents="none"
            material={selectionBeadManifest}
            onFrame={onFrame}
          >
            {prose}
          </Surface>
        )}
        {showChrome && <SelectionTweaks onChange={() => requestGpuFrame(CANVAS_ID)} />}
      </div>
    </div>
  )
}
