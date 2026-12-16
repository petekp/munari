// The left column: a colorful, abstract generative visualization, drawn
// directly from the live knob bag every frame.
//
// This is ordinary page DOM — no Surface, no idle-zero budget. The drift is
// ambient, so the loop runs only while knobsRestClock is active or the power
// fade is moving. It follows the same doctrine as
// genieBounce.ts: one rAF loop writing attributes straight onto
// pre-mounted elements, never a React re-render, because the knob bag can
// change sixty times a second under a dragged rotary and nothing here
// should schedule work for that.

import { useEffect, useRef } from 'react'
import { advanceDrift, artClock, stepFade } from './knobsArtClock'
import { ART_MAX_LAYERS, generateArt, knobsValues } from './knobsLaw'
import { knobsRestClock } from './knobsRest'

export function KnobsArt() {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const layerRefs = useRef<(SVGPolygonElement | null)[]>([])

  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let lastWrite = 0
    artClock.drift = 0
    let lastBackdrop = ''
    let lastBright = ''
    let lastPicture = ''
    // Settling means the clock is at rest and the power fade has finished.
    const settled = () => !knobsRestClock.active() && artClock.lit === (knobsValues.power ? 1 : 0)
    const next = () => {
      raf = settled() ? 0 : requestAnimationFrame(tick)
    }
    const stopListening = knobsRestClock.subscribe(() => {
      if (raf || !knobsRestClock.active()) return
      last = performance.now()
      raf = requestAnimationFrame(tick)
    })
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1)
      last = now
      const rate = knobsRestClock.rate(now)
      // Publish the clock: the scene's light rig reads this so the glints
      // in the metal orbit in the art's exact phase (and freeze with it
      // when the power switch drops).
      artClock.drift = advanceDrift(artClock.drift, dt, rate, knobsValues)
      const drift = artClock.drift

      // The picture's life: power off and it dies dark rather than
      // freezing bright — and because every light the scene owns scales
      // by this same number, the room dies with it. Only the lamps and
      // the phosphor readouts (DOM light, not scene light) survive.
      const target = knobsValues.power ? 1 : 0
      let lit = stepFade(artClock.lit, target, dt)
      if (Math.abs(lit - target) < 0.001) lit = target
      artClock.lit = lit
      // Never fully black: a dead screen still shows its glass.
      const bright = (0.03 + 0.97 * lit).toFixed(3)
      if (bright !== lastBright && rootRef.current) {
        lastBright = bright
        rootRef.current.style.filter = `brightness(${bright})`
      }

      // Dead and settled: the clock is stopped, so the picture cannot
      // have changed — regenerating it and rewriting every polygon
      // would only re-raster an unchanged SVG each frame.
      if (!knobsValues.power && lit === 0) {
        next()
        return
      }

      // The picture drifts slowly, and each polygon write re-rasters a
      // viewport-sized SVG. Painting it at most ~80 times a second is
      // every other frame on a 120 Hz rail and every frame at 60 —
      // invisible either way, and it halves the raster bill exactly
      // where the frame budget is tightest.
      if (now - lastWrite < 12 && knobsRestClock.active()) {
        next()
        return
      }
      lastWrite = now

      // At rest the clock holds, so the picture changes only with the knobs.
      const picture = rate === 0 ? JSON.stringify(knobsValues) + drift : ''
      if (picture !== '' && picture === lastPicture) {
        next()
        return
      }
      lastPicture = picture

      const scene = generateArt(knobsValues, drift)

      scene.layers.forEach((layer, i) => {
        const el = layerRefs.current[i]
        if (!el) return
        el.setAttribute('points', layer.points)
        el.setAttribute('fill', layer.fill)
        el.setAttribute('stroke', layer.stroke)
        el.setAttribute('opacity', String(layer.opacity))
        el.style.display = ''
      })
      for (let i = scene.layers.length; i < ART_MAX_LAYERS; i++) {
        const el = layerRefs.current[i]
        if (el) el.style.display = 'none'
      }
      // The backdrop lives on the container as CSS, so it fills the whole
      // viewport while the SVG letterboxes the art. Written only when the
      // colors actually change — a steady hue costs no style work.
      const backdrop = `linear-gradient(165deg, ${scene.backdropFrom}, ${scene.backdropTo})`
      if (backdrop !== lastBackdrop && rootRef.current) {
        lastBackdrop = backdrop
        rootRef.current.style.background = backdrop
      }

      next()
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      stopListening()
    }
  }, [])

  return (
    <div className="knb-art" ref={rootRef}>
      <svg viewBox="-100 -100 200 200" preserveAspectRatio="xMidYMid meet" aria-hidden>
        {Array.from({ length: ART_MAX_LAYERS }).map((_, i) => (
          <polygon
            key={i}
            ref={(el) => {
              layerRefs.current[i] = el
            }}
            points=""
            strokeWidth={0.6}
          />
        ))}
      </svg>
    </div>
  )
}
