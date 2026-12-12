// The veil scene — a progressive blur over a page that never stops
// being a page (`@petepetrash/munari/gpu`).
//
// The scrolling slab sits inside the scroller (moved in lockstep by the
// compositor) and samples a secondary `exclusive={false}` DOM capture of the
// article, mip-blurred monotonically with depth via `veilBand.material.gen.ts`.

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  Surface,
  SurfaceCanvas,
  requestGpuFrame,
  supportsCapture,
  type SurfaceFrameContext,
} from '@petepetrash/munari/gpu'
import { veilBandManifest, type VeilBandUniforms } from './veilBand.material.gen'
import { VEIL_DEFAULTS, veilReturn, veilStrip } from './veilLaw'
import './veil.css'

const CANVAS_ID = 'veil'
const BAND_H = VEIL_DEFAULTS.height
const UNDERHANG = 120
const WINDOW_H = BAND_H + UNDERHANG
const GLIDE_MS = 180

function VeilSheet() {
  return (
    <div className="veil-sheet">
      <header className="veil-head">
        <h1>
          mun<em>ari</em>
        </h1>
      </header>
      <article className="veil-article">
        <div className="veil-kicker">progressive blur</div>
        <h2>The veil</h2>
        <p>
          Scroll this page. The bottom of the viewport is a band of blur that
          deepens with depth: sharp at its top edge, dissolved at the bottom,
          and every line of text passes through the whole gradient on its way
          out. The web has one word for blur behind things,{' '}
          <strong>backdrop-filter</strong>, and it comes in exactly one
          strength at a time. A gradient of blur means stacking masked copies
          of the effect and hoping the seams stay hidden.
        </p>
        <p>
          This band is one copy of the page and one pass of arithmetic. The
          article you are reading is captured as a texture, and a shader
          samples it with a blur radius that follows a fixed profile: zero at
          the seam, so the band's top edge is the content to the pixel, then a
          smooth ramp to full radius. The profile is a pure function with its
          own tests; the shader is its twin.
        </p>
        <p>
          The part worth noticing is what did not change. This page is still a
          page. The text under the veil can be selected, the links can be
          clicked, and scrolling is the browser's own scrolling — the blur
          band never takes a pointer event. Scrolling does not even repaint
          the capture: the texture is the whole article, and the band just
          shifts where it reads.
        </p>
        <div className="veil-specimen">
          <h3>specimen — hairlines and figures</h3>
          <table>
            <tbody>
              <tr>
                <td>band depth</td>
                <td>{BAND_H} px</td>
              </tr>
              <tr>
                <td>radius at the seam</td>
                <td>0 px, exactly</td>
              </tr>
              <tr>
                <td>radius at the far edge</td>
                <td>{VEIL_DEFAULTS.maxRadius} px</td>
              </tr>
              <tr>
                <td>ramp</td>
                <td>smoothstep^{VEIL_DEFAULTS.curve}</td>
              </tr>
              <tr>
                <td>kernel</td>
                <td>25-tap mip-filtered disk</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Tables are the honest test card for a blur. Hairline rules alias
          first, tabular figures smear second, and a cheap kernel turns both
          into ghosting before body text shows anything. Watch this one cross
          the band.
        </p>
        <p>
          Apple has shipped this gradient for years — the notification shade,
          the now-playing screen, the dock's shelf all dissolve their content
          progressively rather than behind one flat pane. That whole family of
          material behavior was native-only. The point of this scene is that
          the ingredient it needed was never the shader; it was a way to hand
          a shader the page's own paint and keep the page alive underneath.
        </p>
        <p>
          The last lines of this article will spend the longest inside the
          veil, which is the point at which a demo becomes furniture: read to
          the end, and the end arrives through the blur.
        </p>
      </article>
    </div>
  )
}

function stepGate(matched: boolean, matchedSince: { current: number | null }): number {
  if (!matched) {
    matchedSince.current = null
  } else if (matchedSince.current === null) {
    matchedSince.current = performance.now()
  }
  return matched && matchedSince.current !== null
    ? veilReturn(performance.now() - matchedSince.current, VEIL_DEFAULTS)
    : 0
}

export function VeilApp() {
  const [supported] = useState(() => supportsCapture())
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const slabRef = useRef<HTMLDivElement | null>(null)
  const lastScrollRef = useRef(0)
  const matchedSinceRef = useRef<number | null>(null)
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)

  const syncSlabTransform = useCallback((): number => {
    const scroller = pageRef.current
    const slab = slabRef.current
    const sheet = sheetRef.current
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const st = scroller?.scrollTop ?? 0
    // oxlint-disable-next-line lab-scenes/no-window-size -- the fallback before the scroller mounts; the scroller fills the window
    const viewH = scroller?.clientHeight ?? window.innerHeight
    const contentH = sheet?.offsetHeight ?? WINDOW_H
    const ty = Math.max(0, Math.min(Math.round((st + viewH - BAND_H) * dpr) / dpr, contentH - WINDOW_H))
    if (slab) slab.style.transform = `translate3d(0, ${ty}px, 0)`
    return ty
  }, [])

  useLayoutEffect(() => {
    const el = sheetRef.current
    if (!el) return
    const measure = () => {
      const w = Math.max(1, Math.round(el.offsetWidth))
      const h = Math.max(1, Math.round(el.offsetHeight))
      setDims((cur) => (cur?.w === w && cur.h === h ? cur : { w, h }))
      syncSlabTransform()
      requestGpuFrame(CANVAS_ID)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)

    const wake = () => {
      lastScrollRef.current = performance.now()
      syncSlabTransform()
      requestGpuFrame(CANVAS_ID)
    }
    document.addEventListener('scroll', wake, { capture: true, passive: true })
    window.addEventListener('resize', wake, { passive: true })
    void document.fonts?.ready.then(measure)
    return () => {
      ro.disconnect()
      document.removeEventListener('scroll', wake, { capture: true })
      window.removeEventListener('resize', wake)
    }
  }, [syncSlabTransform])

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext<VeilBandUniforms>) => {
      const ty = syncSlabTransform()
      const dpr = Math.max(1, ctx.viewport.dpr || window.devicePixelRatio || 1)
      const liveW = Math.max(1, Math.round(sheetRef.current?.offsetWidth ?? ctx.size[0]))
      const liveH = Math.max(1, Math.round(sheetRef.current?.offsetHeight ?? ctx.size[1]))
      const matched = liveW === Math.round(ctx.size[0]) && liveH === Math.round(ctx.size[1])
      const gate = stepGate(matched, matchedSinceRef)
      const slabW = slabRef.current?.offsetWidth || ctx.viewport.width

      ctx.setPose({ x: 0, y: 0, z: 0 })
      ctx.setUniforms({
        content: [liveW, liveH],
        slabSize: [slabW, WINDOW_H],
        band: [0, BAND_H, VEIL_DEFAULTS.maxRadius, VEIL_DEFAULTS.curve],
        params: [ty, dpr, VEIL_DEFAULTS.fade, gate],
      })
      void veilStrip
      return performance.now() - lastScrollRef.current < GLIDE_MS || gate < 1
    },
    [syncSlabTransform],
  )

  return (
    <div className="veil-page" ref={pageRef}>
      <div ref={sheetRef}>
        <VeilSheet />
      </div>

      {supported && (
        <div className="veil-slab" ref={slabRef} style={{ height: WINDOW_H }}>
          <SurfaceCanvas
            softwareRendering="allow"
            id={CANVAS_ID}
            pointerMode="surfaces"
            frameloop="demand"
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
          />
        </div>
      )}

      {supported && dims && (
        <Surface
          canvasId={CANVAS_ID}
          exclusive={false}
          inScene={true}
          size={[dims.w, dims.h]}
          resolution={2}
          placement="manual"
          pointerEvents="none"
          material={veilBandManifest}
          onFrame={onFrame}
        >
          <VeilSheet />
        </Surface>
      )}
    </div>
  )
}
