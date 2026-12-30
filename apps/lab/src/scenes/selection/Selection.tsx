// Selection — the chosen words, as a bead of glass (`@petepetrash/munari/gpu`).
//
// The visible paragraph stays native HTML with transparent `::selection` while
// an ElementSurface draws a kept copy of it in place and paints the welded
// liquid-glass lens, Snell dispersion, frost, cast shadow, and caustic gleam
// over it in one pass. The canvas wraps the prose, so the two scroll together.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ElementSurface,
  Surface,
  SurfaceCanvas,
  requestGpuFrame,
  useCaptureSupport,
  type SurfaceFrameContext,
  type SurfaceStatus,
} from '@petepetrash/munari/gpu'
import { showChrome } from '../../bareMode'
import { selectionBeadManifest, type SelectionBeadUniforms } from './selectionBead.material.gen'
import { fitLineBudget, selectionLines, stripsFor, type Box } from './selectionStripsLaw'
import { followStrokes } from './selectionStroke'
import { selectionTuning } from './selectionTuning'
import { SelectionTweaks } from './selectionTweaks'
import './selection.css'

const CANVAS_ID = 'selection'
// The material's strip array is sized in its source; the manifest's initial
// uniforms carry that length here without importing the shader compiler.
const STRIP_SLOTS = selectionBeadManifest.customUniforms?.initial.rects.length ?? 0
if (STRIP_SLOTS === 0) throw new Error('The selection-bead manifest declares no strip slots.')
// Each strip reaches this far past its line's glyph box.
const STRIP_PAD_PX = 2
// Until a mouse or pen moves or a finger moves one end, the light rests this
// far above and left of the selection's centre, where a resting mouse usually
// sits, so the shadow falls down and right at the same length wherever the
// selection is.
const RESTING_LIGHT_OFFSET_PX = 220
// A finger moves one end a word at a time. The light covers each step at this
// time constant instead of jumping with it.
const LIGHT_EASE_S = 0.08
const PROSE = [
  'Anyone who uses a properly designed object feels the presence of an artist who has worked for him, bettering his living conditions and encouraging him to develop his taste and sense of beauty.',
  'The designer of today re-establishes the long-lost contact between art and the public, between living people and art as a living thing. Instead of pictures for the drawing-room, electric gadgets for the kitchen. There should be no such thing as art divorced from life.',
]

type Vec4 = [number, number, number, number]

interface BeadState {
  rects: Vec4[]
  placed: Vec4[]
  count: number
  len: number
  cx: number
  cy: number
  lightX: number
  lightY: number
  lightToX: number
  lightToY: number
  pointerLit: boolean
  on: number
  target: number
}

/**
 * The page boxes of the selected text inside `root`, one per text fragment,
 * measured from `root`. Every range counts: Firefox adds one per
 * Ctrl/Cmd-drag.
 */
function selectedFragments(ranges: readonly Range[], root: HTMLElement): Box[] {
  const host = root.getBoundingClientRect()
  const fragments: Box[] = []
  const piece = document.createRange()
  for (const range of ranges) {
    if (range.collapsed) continue
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!(node instanceof Text) || !range.intersectsNode(node)) continue
      piece.selectNodeContents(node)
      if (range.startContainer === node) piece.setStart(node, range.startOffset)
      if (range.endContainer === node) piece.setEnd(node, range.endOffset)
      if (piece.collapsed) continue
      for (const r of piece.getClientRects()) {
        if (r.width > 1 && r.height > 1) fragments.push({ left: r.left - host.left, top: r.top - host.top, width: r.width, height: r.height })
      }
    }
  }
  return fragments
}

function browserRanges(): Range[] {
  const selection = document.getSelection()
  return selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i)) : []
}

/** The end the last change moved: 'start', 'end', or null when both ends moved or neither did. */
function movedEnd(before: Range | null, now: Range): 'start' | 'end' | null {
  if (!before || before.collapsed || now.collapsed) return null
  const startMoved = before.startContainer !== now.startContainer || before.startOffset !== now.startOffset
  const endMoved = before.endContainer !== now.endContainer || before.endOffset !== now.endOffset
  if (startMoved === endMoved) return null
  return startMoved ? 'start' : 'end'
}

export function SelectionApp() {
  const supported = useCaptureSupport()
  const [surfaceSupported, setSurfaceSupported] = useState(false)
  const onStatusChange = useCallback((status: SurfaceStatus) => setSurfaceSupported(status.supported), [])
  // The Surface reports only while it is mounted, so its last answer counts
  // only while capture still lets it mount.
  const beadCanDraw = supported && surfaceSupported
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
    rects: Array.from({ length: STRIP_SLOTS }, (): Vec4 => [0, 0, 0, 0]),
    placed: Array.from({ length: STRIP_SLOTS }, (): Vec4 => [0, 0, 0, 0]),
    count: 0,
    len: 0,
    cx: 0,
    cy: 0,
    lightX: 0,
    lightY: 0,
    lightToX: 0,
    lightToY: 0,
    pointerLit: false,
    on: 0,
    target: 0,
  })

  // Whether the last press was a finger. The light then goes to the end that moved.
  const touchSelects = useRef(false)
  const lastRange = useRef<Range | null>(null)
  const strokeRange = useRef<Range | null>(null)

  useEffect(() => {
    // A refusal stops onFrame, so the fade-out that would end the lift never
    // runs; the bead ends here instead, or its last strips return at full
    // strength if the Surface recovers.
    if (!beadCanDraw) {
      const b = bead.current
      b.on = 0
      b.target = 0
      finishingRef.current = false
      if (activeRef.current) {
        activeRef.current = false
        setActive(false)
      }
    }
    const read = () => {
      const b = bead.current
      const prose = live.current
      const ranges = strokeRange.current ? [strokeRange.current] : browserRanges()
      const lines = prose && beadCanDraw ? selectionLines(selectedFragments(ranges, prose)) : []
      const range = ranges[0]?.cloneRange() ?? null
      const handle = range && touchSelects.current ? movedEnd(lastRange.current, range) : null
      lastRange.current = range
      if (lines.length === 0) {
        if (touchSelects.current) b.pointerLit = false
        if (b.target === 0) return
        b.target = 0
        requestGpuFrame(CANVAS_ID)
        return
      }
      const strips = stripsFor(fitLineBudget(lines, STRIP_SLOTS), STRIP_PAD_PX)
      let area = 0
      let cx = 0
      let cy = 0
      strips.forEach((strip, i) => {
        b.rects[i] = [strip.left, strip.top, strip.width, strip.height]
        const a = strip.width * strip.height
        area += a
        cx += (strip.left + strip.width / 2) * a
        cy += (strip.top + strip.height / 2) * a
      })
      b.count = strips.length
      b.len = Math.sqrt(area)
      b.cx = cx / Math.max(area, 1)
      b.cy = cy / Math.max(area, 1)
      const line = handle === 'start' ? lines[0] : handle === 'end' ? lines.at(-1) : undefined
      if (line) {
        b.pointerLit = true
        b.lightToX = handle === 'start' ? line.left : line.left + line.width
        b.lightToY = line.top + line.height / 2
      } else if (!b.pointerLit) {
        b.lightX = b.lightToX = b.cx - RESTING_LIGHT_OFFSET_PX
        b.lightY = b.lightToY = b.cy - RESTING_LIGHT_OFFSET_PX
      }
      b.target = 1
      finishingRef.current = false
      if (!activeRef.current) {
        activeRef.current = true
        setActive(true)
      }
      requestGpuFrame(CANVAS_ID)
    }
    document.addEventListener('selectionchange', read)
    // Without the bead nothing would show a stroke, so a finger selects as the browser does.
    const stopStrokes = proseEl && beadCanDraw
      ? followStrokes(proseEl, (range) => {
          strokeRange.current = range
          read()
        })
      : null
    // A resize or a font swap reflows the prose under a selection that has
    // not changed, so no selectionchange arrives to move the strips.
    const reflow = new ResizeObserver(read)
    if (proseEl) reflow.observe(proseEl)
    document.fonts.addEventListener('loadingdone', read)
    read()
    return () => {
      document.removeEventListener('selectionchange', read)
      document.fonts.removeEventListener('loadingdone', read)
      reflow.disconnect()
      stopStrokes?.()
      strokeRange.current = null
    }
  }, [proseEl, beadCanDraw])

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const el = live.current
      if (!el || e.pointerType === 'touch') return
      const r = el.getBoundingClientRect()
      bead.current.pointerLit = true
      bead.current.lightX = bead.current.lightToX = e.clientX - r.left
      bead.current.lightY = bead.current.lightToY = e.clientY - r.top
      if (activeRef.current || bead.current.target > 0) {
        requestGpuFrame(CANVAS_ID)
      }
    }
    const press = (e: PointerEvent) => { touchSelects.current = e.pointerType === 'touch' }
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerdown', press, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerdown', press, { capture: true })
    }
  }, [])

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext<SelectionBeadUniforms>) => {
      if (ctx.phase === 'page') return false
      const b = bead.current
      if (ctx.presentation === 'scene') {
        const k = 1 - Math.exp(-(ctx.dtMs * 0.001) / 0.055)
        b.on += (b.target - b.on) * k
        if (Math.abs(b.target - b.on) <= 1e-4) b.on = b.target
        if (b.target === 0 && b.on <= 1e-3) b.on = 0
        const lightK = 1 - Math.exp(-(ctx.dtMs * 0.001) / LIGHT_EASE_S)
        b.lightX += (b.lightToX - b.lightX) * lightK
        b.lightY += (b.lightToY - b.lightY) * lightK
        if (Math.hypot(b.lightToX - b.lightX, b.lightToY - b.lightY) < 0.1) {
          b.lightX = b.lightToX
          b.lightY = b.lightToY
        }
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

      for (let i = 0; i < b.count; i++) {
        const rect = b.rects[i]
        const out = b.placed[i]
        if (!rect || !out) continue
        out[0] = rect[0] + origin[0]
        out[1] = rect[1] + origin[1]
        out[2] = rect[2]
        out[3] = rect[3]
      }
      ctx.setUniforms({
        rects: b.placed,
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

      if (b.target === 0 && b.on === 0) {
        if (!finishingRef.current && activeRef.current) {
          finishingRef.current = true
          activeRef.current = false
          queueMicrotask(() => setActive(false))
        }
        return false
      }
      const lightMoves = b.lightX !== b.lightToX || b.lightY !== b.lightToY
      return lightMoves || Math.abs(b.target - b.on) > 1e-4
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
    <div className="sel-app" data-bead={beadCanDraw ? '' : undefined}>
      <div className="sel-page">
        {supported ? (
          <SurfaceCanvas softwareRendering="allow" id={CANVAS_ID} pointerMode="surfaces" frameloop="demand">
            {prose}
          </SurfaceCanvas>
        ) : prose}
        {supported && <Surface.Prewarm canvasId={CANVAS_ID} surfaces={[{ material: selectionBeadManifest }]} />}
        {supported && (
          <ElementSurface
            canvasId={CANVAS_ID}
            element={proseEl}
            exclusive={false}
            inScene={active}
            resolution={4}
            material={selectionBeadManifest}
            onFrame={onFrame}
            onStatusChange={onStatusChange}
          />
        )}
        {showChrome && <SelectionTweaks onChange={() => requestGpuFrame(CANVAS_ID)} />}
      </div>
    </div>
  )
}
