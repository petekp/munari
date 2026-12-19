// Backlight corona — the glow of the backlit artwork wrapping the slab's
// edge, drawn from a small screen-mapped picture of the art.
//
// The law: the picture is redrawn and uploaded only when the art changes,
// and its canvas takes the storage the renderer uploads without a readback
// (knobsUploadCanvas.ts, decisions.md #74). While the art drifts it changes
// every frame: on SwiftShader in an amd64 container (Chrome 159, m2,
// 2026-12-19) each upload of the GPU-backed canvas held the main thread
// 286-294 ms.
//
// Ownership: Knobs' PanelRig writes the backlight footprint each frame and
// mounts this; this module paints, uploads and draws the corona.

import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { artClock } from './knobsArtClock'
import { FACE_Z, noRaycast } from './knobsDimensions'
import { artHeight } from './knobsDock'
import { BEZEL_LIP, PANEL_RADIUS } from './knobsGeometry'
import { generateArt, knobsValues } from './knobsLaw'
import { createCoronaMaterial, createCoronaValues } from './knobsNodes'
import type { RailRect } from './knobsPanelMotion'
import { knobsTuning } from './knobsTuning'
import { uploadCanvasContext } from './knobsUploadCanvas'

/** The slab's footprint on the art plane, which the corona traces. */
export interface BacklightFootprint {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** Quad margin past the slab: bezel lip + the corona's outward skirt at
 *  the tweak panel's CEILING (outReach slides to 28) + AA slack — the
 *  quad must never crop a corona the tuning surface can ask for. */
const CORONA_MARGIN = BEZEL_LIP + 32

/** The corona's screen-mapped picture of the artwork: `generateArt`
 *  drawn small, in the page's own mapping (viewport-filling backdrop,
 *  art square centered, `meet`-scaled), then self-blurred so the flat
 *  polygons arrive with soft edges. NOT the equirectangular environment
 *  canvas — that one is warped for reflections and cannot be sampled by
 *  screen position. */
const LEAK_W = 256
const LEAK_H = 144

/**
 * The backlight, from first principles: the artwork IS the emitter — a
 * lightbox the slab floats in front of. Nothing the slab does can make
 * an emitter brighter, so this material paints NO light outward onto
 * the picture; every prior halo did, and every one read as a sticker,
 * because it was light standing where light cannot go. What a viewer
 * really sees is the opposite: the bright surround blooming over the
 * occluder's edge INWARD — a hot thin corona straddling the silhouette,
 * wearing the local color of the VISIBLE art just beyond it, and a soft
 * veil bleeding a few dozen px onto the dark face before dying into it.
 * The dark face is what retires the falloff problem: additive light
 * fading into black has no visible endpoint left to crop.
 *
 * The falloffs are compact-support and C1 at their ends: (1-t)^2
 * reaches zero in value and slope together. The session's lesson,
 * learned three ways: an exponential never reaches zero, whatever is
 * nonzero where the support ends becomes a hard edge, and a falloff that
 * reaches zero with a nonzero slope still shows a Mach band. The spill
 * is tone-mapped (1 - exp(-x)), never squared-and-gained into channel
 * clipping — the clipped rim is what turned dusty pink art into a neon
 * tube.
 */
export function BacklightCorona({ rect, backlight }: { rect: RailRect; backlight: BacklightFootprint }) {
  const gl = useThree((s) => s.gl)
  const assets = useMemo(() => {
    const ctx = uploadCanvasContext(gl, LEAK_W, LEAK_H)
    const { canvas } = ctx
    const tex = new THREE.CanvasTexture(canvas)
    const uniforms = createCoronaValues(PANEL_RADIUS + BEZEL_LIP)
    const mat = createCoronaMaterial(tex, uniforms)
    return { canvas, ctx, tex, mat, uniforms, key: '' }
  }, [gl])
  useEffect(
    () => () => {
      assets.tex.dispose()
      assets.mat.dispose()
    },
    [assets],
  )

  useFrame((state) => {
    // Rebake the little picture only when the picture changed — the
    // same key discipline as ArtEnvironment, so a still artwork costs
    // no canvas work and no texture upload.
    const v = knobsValues
    const { width: vw, height: vh } = state.size
    // The art's box: the whole window, or the room above a panel under it.
    const artH = artHeight(vw, vh, rect.h)
    const key = `${vw}x${vh}x${artH}|${artClock.drift}|${v.hue}|${v.palette}|${v.chroma}|${v.layers}|${v.complexity}|${v.spread}|${v.mirror}`
    if (key !== assets.key) {
      assets.key = key
      const { ctx } = assets
      const art = generateArt(v, artClock.drift)
      // The page's backdrop: linear-gradient(165deg, from, to) — CSS
      // angles point the way the gradient runs, clockwise from up.
      const dirX = Math.sin((165 * Math.PI) / 180)
      const dirY = -Math.cos((165 * Math.PI) / 180)
      const len = (Math.abs(dirX) * LEAK_W + Math.abs(dirY) * LEAK_H) / 2
      const bg = ctx.createLinearGradient(
        LEAK_W / 2 - dirX * len,
        LEAK_H / 2 - dirY * len,
        LEAK_W / 2 + dirX * len,
        LEAK_H / 2 + dirY * len,
      )
      bg.addColorStop(0, art.backdropFrom)
      bg.addColorStop(1, art.backdropTo)
      ctx.globalAlpha = 1
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, LEAK_W, LEAK_H)
      // The art square, centered and `meet`-scaled exactly as the
      // page's SVG maps its -100..100 viewBox into the art's box.
      const scale = Math.min(vw, artH) / 200
      const sx = LEAK_W / vw
      const sy = LEAK_H / vh
      for (const layer of art.layers) {
        ctx.globalAlpha = layer.opacity
        ctx.fillStyle = layer.fill
        ctx.beginPath()
        layer.points.split(' ').forEach((pair, i) => {
          const [x, y] = pair.split(',').map(Number)
          const cx = (vw / 2 + x * scale) * sx
          const cy = (artH / 2 + y * scale) * sy
          if (i === 0) ctx.moveTo(cx, cy)
          else ctx.lineTo(cx, cy)
        })
        ctx.closePath()
        ctx.fill()
      }
      ctx.globalAlpha = 1
      // Soften the bake over itself: the art is flat polygons with
      // hard edges, and a corona sampled from a hard-edged field
      // inherits the hard edges. Real glare is pre-blurred by the eye.
      ctx.filter = 'blur(2px)'
      ctx.drawImage(assets.canvas, 0, 0)
      ctx.filter = 'none'
      assets.tex.needsUpdate = true
    }

    const u = assets.uniforms
    u.half.value.set(backlight.w / 2, backlight.h / 2)
    u.view.value.set(state.size.width, state.size.height)
    u.center.value.set(backlight.x, backlight.y)
    u.lit.value = artClock.lit
    // The tuned numbers, dripped from knobsTuning each frame. The defaults
    // are the committed look; an untouched tweak panel renders the same
    // corona the constants used to.
    const t = knobsTuning
    u.outReach.value = t.coronaOut
    u.veilReach.value = t.coronaVeil
    u.coreTauOut.value = t.coronaEdgeOut
    u.coreTauIn.value = t.coronaEdgeIn
    u.coreGain.value = t.coronaCore
    u.veilGain.value = t.coronaVeilGain
    u.toneK.value = t.coronaTone
    u.spill.value = t.coronaSpill
    u.litFloor.value = t.coronaLitFloor
    u.litKnee.value = t.coronaLitKnee
  })

  return (
    // In FRONT of the face: the corona is light wrapping the edge
    // toward the viewer. It draws over the face's rim (and the shade),
    // and the standing hardware still occludes it by depth.
    <mesh material={assets.mat} position={[0, 0, FACE_Z + 0.12]} raycast={noRaycast}>
      <planeGeometry args={[rect.w + CORONA_MARGIN * 2, rect.h + CORONA_MARGIN * 2]} />
    </mesh>
  )
}
