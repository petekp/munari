// Finish material — a physical body wearing a Surface capture, with the
// capture either lit as the body's albedo, composited over the lit body
// unlit, or, when the finish has no color, lit as the whole body.
//
// The law: the capture is premultiplied in its sRGB encoding (decisions.md
// #5, #48), so it composites over an opaque body in that encoding, as the
// page does, and only then decodes. Over an opaque body that composite is
// the alpha divide's whole job: the result has alpha 1, and no decoded
// premultiplied sample is ever divided. Output goes through
// premultipliedOutput or encodedOutput, because SurfaceCanvas's pipeline
// re-encodes fragments and a bare output lands too dark where it is
// translucent (decisions.md #72). A finish with no color lights the
// capture itself, as Surface.LitMaterial did: the straight color is the
// albedo and three premultiplies the result, which re-encodes to the
// page's value at every coverage.
//
// SurfaceCanvas draws without tone mapping, so the page's colors land
// exact. Lit bodies then clip: measured 2026-11-24 on m2 (Chrome for Testing
// 156, 1440×900 at 2x), satin polymer clipped over 53% of the form card from
// the room environment alone and 88% with the studio light at power 2.4,
// which flattens the finish to white. A colored body's lit result goes
// through finishToneMap, which rolls off the highlights. Unlit text is laid
// over the tone-mapped body untouched.
//
// Lit text is printed ink, a dielectric: as the albedo of a metal body it
// became a dark mirror, and the dark "Add to bag" pill on anodized aluminum
// lost its label (2026-11-24 review). Where the capture covers the body,
// metalness falls to 0 and the ink takes its own roughness and full
// dielectric reflection.
//
// The normal is shading only. The edge and relief bend no vertex, so the
// pointer still maps through the mesh UV. The normal is built in the card's
// own frame (x right, y up, z out of the face), whose axes finishNormals.ts
// finds for a flat, turned or bent mesh.
//
// A layer the finish holds compiles, and its amount is a uniform, so an
// amount crossing zero rebuilds nothing. three compiles clear coat, sheen
// and anisotropy when their node is set, so a present layer sets the node
// to the finish's uniform for it (finishUniforms.ts says why not three's
// own property).
//
// Ownership: this module builds the node graph from the base and the layer
// code that has loaded (finishLayerCode.ts). SurfaceFinishMaterial owns the
// capture view and the writes before each draw; finishRig places the lights.

import { type Node, type TextureNode } from 'three/webgpu'
import { ALPHA_DISCARD_FLOOR } from '@munari/core'
import {
  clamp,
  dFdx,
  dFdy,
  Discard,
  dot,
  float,
  Fn,
  materialClearcoatRoughness,
  materialIOR,
  materialMetalness,
  materialOpacity,
  materialRoughness,
  materialSpecularIntensity,
  max,
  min,
  mix,
  normalize,
  output,
  positionViewDirection,
  Schlick_to_F0,
  select,
  sqrt,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'

import { encodeSurfaceColor, encodedOutput } from '../../lib/surfaceOutput'
import { applyCornerMask } from '../../lib/surfaceRadius'
import { cardOutline } from './cardOutline'
import { chunkCode, type FinishLayerCode } from './finishLayerCode'
import type { KeyKind } from './finishRig'
import { FinishPhysicalMaterial } from './finishLightingModel'
import { finishToneMap } from './finishToneMap'
import { cardAxes, type CardAxes } from './finishNormals'
import type { Transmitted } from './finishTransmission'
import type { FinishLayers, FinishUniforms } from './finishUniforms'
import { screenNoise } from './screenNoise'
import type { SurfaceDetailKind } from './surfaceFinish'

// Screen-print ink dries semi-matte. By eye, unmeasured.
const INK_ROUGHNESS = 0.5
// A quarter-round edge is vertical at the rim. Capping 1 − u² here holds
// the steepest slope at 1/√0.08, about 74°, so the rim pixel keeps a
// finite normal.
const RIM_SLOPE_FLOOR = 0.08
// Specular anti-aliasing after Kaplanyan et al., "Stable Specular
// Highlights" (HPG 2016): the normal's change across a pixel, as variance
// at their SIGMA2 0.25, widens alpha² by twice that, capped at their KAPPA
// 0.18. A rounded edge turns its normal about 10° per CSS px, so a coat at
// roughness 0.02 reflected the softbox there as a band under one device
// pixel wide, which flickered pixel to pixel along glazed ceramic's lower
// rim (m2 probe, 2026-11-25: luminance jumped 13 per pixel there, under 0.2
// on every other rim).
const FILTER_SIGMA2 = 0.25
const FILTER_KAPPA = 0.18
// How far the fibers and formation tint the body, per unit of relief
// slope: kraft's 0.04 slope moves its body color by about ±10%. By eye,
// unmeasured.
const FIBER_TINT_PER_SLOPE = 2.5
// Just under one 8-bit level, so a color already on a level, such as the
// page's ink, rounds back to it. Same as DITHER_SPAN in
// packages/cli/src/finishAuthor.ts.
const DITHER_SPAN = 0.98 / 255

/**
 * Premultiplied encoded color with each pixel moved by up to half an 8-bit
 * level, so smooth light on a dark card does not show the levels as bands.
 * Every channel moves alike, which keeps the grain gray.
 */
function dithered(color: Node<'vec4'>): Node<'vec4'> {
  return vec4(max(color.rgb.add(screenNoise().sub(0.5).mul(DITHER_SPAN)), vec3(0)), color.a)
}

interface EdgeProfile {
  readonly slope: Node<'vec2'>
  readonly towardRim: Node<'float'>
}

/**
 * A rounded edge `width` px wide, falling outward from a rounded-rect
 * card of half size `half` and corner radii `radii` (tl, tr, br, bl):
 * its slope, and how far across the edge `p` is, 0 where the flat face
 * ends and 1 at the rim. `p` is CSS px from the card's center, y down.
 */
function edgeProfile(
  p: Node<'vec2'>,
  half: Node<'vec2'>,
  radii: Node<'vec4'>,
  width: Node<'float'>,
): EdgeProfile {
  // An edge wider than its corner radius has contours that meet the
  // corner's diagonal in a crease, which read as a mitred bevel on velvet's
  // 64 px edge (2026-11-25 shots). Rounding the field at the edge's width
  // keeps every contour round.
  const { distance, outward } = cardOutline(p, half, radii, width)
  const towardRim = float(1).sub(clamp(distance.negate().div(max(width, float(1e-3))), float(0), float(1)))
  const hasEdge = width.greaterThan(0.5)
  const slope = towardRim.div(sqrt(max(float(1).sub(towardRim.mul(towardRim)), float(RIM_SLOPE_FLOOR))))
  return { slope: outward.mul(select(hasEdge, slope, float(0))), towardRim: select(hasEdge, towardRim, float(0)) }
}

/** Perceptual roughness widened by the normal's change across the pixel. */
function filteredRoughness(roughness: Node<'float'>, normal: Node<'vec3'>): Node<'float'> {
  const dx = dFdx(normal)
  const dy = dFdy(normal)
  const variance = dot(dx, dx).add(dot(dy, dy)).mul(FILTER_SIGMA2)
  const alpha = roughness.mul(roughness)
  const alpha2 = clamp(alpha.mul(alpha).add(min(variance.mul(2), float(FILTER_KAPPA))), float(0), float(1))
  return sqrt(sqrt(alpha2))
}

/** The turn of the finish's relief, or null where it has no angle and carries no code for one. */
function grainOf({ turned }: FinishLayers, { grain }: FinishUniforms): Node<'vec2'> | null {
  return turned ? grain : null
}

/** Where content point `p` falls on relief turned by `grain`, its (cos, sin) clockwise. */
function onGrain(p: Node<'vec2'>, grain: Node<'vec2'> | null): Node<'vec2'> {
  return grain ? vec2(p.x.mul(grain.x).add(p.y.mul(grain.y)), p.y.mul(grain.x).sub(p.x.mul(grain.y))) : p
}

/** A slope read on the turned relief, back in content axes. */
function offGrain(slope: Node<'vec2'>, grain: Node<'vec2'> | null): Node<'vec2'> {
  return grain ? vec2(slope.x.mul(grain.x).sub(slope.y.mul(grain.y)), slope.x.mul(grain.y).add(slope.y.mul(grain.x))) : slope
}

/** Whether a finish's relief sits in its clear coat rather than its base. */
function reliefIsInCoat(detail: SurfaceDetailKind | null): boolean {
  return detail === 'orange-peel' || detail === 'glaze'
}

// ── material ───────────────────────────────────────────────────────────

/** Changes a finish's shading in its own frame, for a scene that bends or turns the card. */
export interface FinishShadingInputs {
  /** Maps each normal the finish builds (base, coat and the flat face), in view space; three normalizes the result. */
  readonly normal?: (normal: Node<'vec3'>) => Node<'vec3'>
  /** Maps the body color, in linear light, after the rim, crackle and fiber tint and before the film. */
  readonly bodyColor?: (color: Node<'vec3'>) => Node<'vec3'>
}

export interface FinishMaterialInputs extends FinishShadingInputs {
  /** The capture: encoded, premultiplied (decisions.md #5). */
  readonly capture: TextureNode
  readonly size: Node<'vec2'>
  readonly radii: Node<'vec4'>
  /** Corner coverage, 1 inside and 0 outside. */
  readonly cornerMask: Node<'float'>
  readonly uniforms: FinishUniforms
  /** The key the material's lights are for. */
  readonly keyKind: KeyKind
}

/** A material wearing `layers`, whose chunks `code` holds. */
export function createFinishMaterial(inputs: FinishMaterialInputs, layers: FinishLayers, code: FinishLayerCode): FinishPhysicalMaterial {
  const { capture, cornerMask, size, radii, uniforms } = inputs
  const { detail } = layers
  const mapNormal = inputs.normal ?? ((normal: Node<'vec3'>) => normal)
  const material = new FinishPhysicalMaterial({ transparent: true, depthWrite: false, premultipliedAlpha: true })
  material.bent = layers.bendable ? uniforms.bent : null
  const grain = grainOf(layers, uniforms)
  material.grain = grain
  const gain = material.lightGain
  const texCoord = uv()
  // SAFETY: a texture sample is a vec4; three's types return a bare Node.
  const page = capture.sample(texCoord) as Node<'vec4'>
  const uncovered = float(1).sub(page.a)
  const ownsBody = layers.body !== 'capture'

  const content = vec2(texCoord.x.sub(0.5), float(0.5).sub(texCoord.y)).mul(size)
  const { slope: edge, towardRim } = edgeProfile(content, size.mul(0.5), radii, uniforms.edgeWidth)
  const axes = cardAxes(layers, uniforms.bent)
  const cardNormal = (slope: Node<'vec2'>) => {
    // Content y runs down; the card's frame runs up.
    const inCard = normalize(vec3(slope.x, slope.y.negate(), float(1)))
    const inView = axes ? axes.right.mul(inCard.x).add(axes.up.mul(inCard.y)).add(axes.out.mul(inCard.z)) : inCard
    return normalize(mapNormal(normalize(inView)))
  }
  let withRelief = cardNormal(edge)
  const grainPoint = onGrain(content, grain)
  if (detail !== null) {
    const slope = chunkCode(code[detail], detail).reliefSlope(grainPoint, uniforms.detailScale, uniforms.detailDepth)
    const relief = offGrain(slope, grain)
    // The relief is defined on the flat face. Fading it as the edge turns
    // keeps it from shifting the rim's fast-changing normal pixel to pixel.
    withRelief = cardNormal(edge.add(relief.div(float(1).add(dot(edge, edge)))))
  }
  const edgeOnly = cardNormal(edge)
  const inCoat = reliefIsInCoat(detail)
  const baseNormal = inCoat ? edgeOnly : withRelief
  material.normalNode = baseNormal
  material.roughnessNode = filteredRoughness(materialRoughness, baseNormal)
  if (layers.coat) {
    const coatNormal = inCoat ? withRelief : edgeOnly
    material.clearcoatNode = uniforms.coat
    material.clearcoatNormalNode = coatNormal
    material.clearcoatRoughnessNode = filteredRoughness(materialClearcoatRoughness, coatNormal)
  }
  if (layers.sheen) material.sheenNode = uniforms.sheen
  if (layers.anisotropy) material.anisotropyNode = uniforms.anisotropy

  // SAFETY: three declares this TSL function's layout as vec3 to vec3; its
  // published types leave the result untyped.
  const captureStraight = sRGBTransferEOTF(page.a.greaterThan(0).select(page.rgb.div(page.a), vec3(0))) as Node<'vec3'>
  // A glaze thins fastest near the rim, so its color shifts there most.
  const towardRimColor = towardRim.mul(towardRim).mul(uniforms.rimShift)
  let bodyColor: Node<'vec3'> = ownsBody
    ? mix(uniforms.body, uniforms.rimColor, towardRimColor)
    : mix(captureStraight, uniforms.rimColor, towardRimColor)
  if (layers.crackle) {
    const lines = chunkCode(code.crackle, 'crackle').crackleLines(content, uniforms.crackleScale)
    bodyColor = bodyColor.mul(float(1).sub(lines.mul(uniforms.crackle)))
  }
  if (detail === 'fiber') {
    const density = chunkCode(code.fiber, detail).fiberRelief(grainPoint, uniforms.detailScale).x
    bodyColor = bodyColor.mul(float(1).add(density.mul(uniforms.detailDepth).mul(FIBER_TINT_PER_SLOPE)))
  }
  if (inputs.bodyColor) bodyColor = inputs.bodyColor(bodyColor)
  if (layers.film) {
    // A metal's body color is its reflectance, so the film over it is too.
    const cosTheta = clamp(dot(baseNormal, positionViewDirection), float(0), float(1))
    const film = chunkCode(code.film, 'film')
    const thickness = film.filmThickness(content, uniforms.filmThickness, uniforms.filmVariation, uniforms.filmScale)
    // SAFETY: Schlick_to_F0 is vec3 in and out; three's types return a bare Node.
    const filmF0 = Schlick_to_F0(film.filmReflectance(cosTheta, thickness, uniforms.filmIor, bodyColor), float(1), cosTheta) as Node<'vec3'>
    bodyColor = mix(bodyColor, clamp(filmF0, vec3(0), vec3(1)), uniforms.film)
  }

  const { glass, diffuseBody } = glassBody(layers, code, { normal: baseNormal, axes, content, bodyColor, uniforms })

  // three gives a softbox key no sheen and no key scatter, so the key's share
  // of both is emitted here, scaled by the same gain as three's lights.
  let keyLight: Node<'vec3'> = vec3(0)
  // A point key's sheen is three's own. Until 2026-12-26 every finish added this
  // sheen and the rig blacked it out for a point key, so velvet waiting for its
  // softbox shader drew both: its card pixels rose from sRGB 106 to 122 (m5).
  if (layers.sheen && inputs.keyKind === 'softbox') keyLight = chunkCode(code.sheen, 'sheen').keySheen(baseNormal, uniforms.sheen, uniforms.key)
  if (layers.scatter) {
    const scatter = chunkCode(code.scatter, 'scatter').keyScatter(baseNormal, cardNormal(vec2(0, 0)), towardRim, bodyColor, uniforms.scatter, uniforms.key)
    keyLight = keyLight.add(layers.body === 'lit-text' ? scatter.mul(uncovered) : scatter)
  }
  const keyEmission = keyLight.mul(gain)

  if (layers.body === 'capture') {
    material.colorNode = vec4(bodyColor, page.a)
    material.emissiveNode = keyEmission.add(bodyColor.mul(uniforms.emission))
    // three already applied the capture's coverage and the opacity, so the
    // corner coverage is scaled to match, as the pad mesh expects (#97).
    material.outputNode = Fn(() => {
      // Glass fills the capture's empty area with its own coverage.
      const { alpha, coverage } = glass
        ? { alpha: output.a.add(uncovered), coverage: cornerMask }
        : { alpha: output.a, coverage: cornerMask.mul(materialOpacity) }
      const covered = applyCornerMask(withGlass(output.rgb, alpha, glass, uncovered), coverage)
      Discard(covered.a.lessThan(ALPHA_DISCARD_FLOOR))
      // SAFETY: as above, vec3 to vec3.
      const encoded = sRGBTransferOETF(covered.rgb.div(covered.a)) as Node<'vec3'>
      return encodedOutput(dithered(vec4(encoded.mul(covered.a), covered.a)))
    })()
    return material
  }

  if (layers.body === 'lit-text') {
    material.metalnessNode = materialMetalness.mul(uncovered)
    material.roughnessNode = filteredRoughness(mix(materialRoughness, float(INK_ROUGHNESS), page.a), baseNormal)
    material.specularIntensityNode = mix(materialSpecularIntensity, float(1), page.a)
    // SAFETY: as above, vec3 to vec3.
    const bodyEncoded = sRGBTransferOETF(diffuseBody) as Node<'vec3'>
    // SAFETY: as above, vec3 to vec3.
    const albedo = sRGBTransferEOTF(page.rgb.add(bodyEncoded.mul(uncovered))) as Node<'vec3'>
    material.colorNode = vec4(albedo, 1)
    material.emissiveNode = keyEmission.add(albedo.mul(uniforms.emission))
    material.outputNode = Fn(() => {
      const lit = withGlass(finishToneMap(output.rgb), output.a, glass, uncovered)
      // Glass over an empty canvas is translucent, so its light is encoded at full coverage and then weighted, as in underPage.
      const straight = encodeSurfaceColor(vec4(lit.rgb.div(max(lit.a, float(1e-4))).saturate(), 1)).rgb
      const covered = applyCornerMask(glass ? vec4(straight.mul(lit.a), lit.a) : encodeSurfaceColor(lit), cornerMask)
      Discard(covered.a.lessThan(ALPHA_DISCARD_FLOOR))
      return encodedOutput(dithered(covered))
    })()
    return material
  }

  material.colorNode = vec4(diffuseBody, 1)
  material.emissiveNode = keyEmission.add(diffuseBody.mul(uniforms.emission))
  material.outputNode = Fn(() => {
    // The canvas stores 0..1, so what the roll-off leaves above 1 clips
    // before the composite rather than bleeding into the text's antialiased
    // edge.
    const covered = applyCornerMask(underPage(page, finishToneMap(output.rgb), glass, uncovered), cornerMask)
    Discard(covered.a.lessThan(ALPHA_DISCARD_FLOOR))
    return encodedOutput(dithered(covered))
  })()
  return material
}

interface GlassBody {
  readonly glass: Transmitted | null
  /** The body color the lights shade diffusely, linear light. */
  readonly diffuseBody: Node<'vec3'>
}

interface GlassInputs {
  readonly normal: Node<'vec3'>
  /** The card's axes in view space, or null when they are the camera's. */
  readonly axes: CardAxes | null
  readonly content: Node<'vec2'>
  /** Linear light. */
  readonly bodyColor: Node<'vec3'>
  readonly uniforms: FinishUniforms
}

/**
 * Glass passes `amount` of its light through and the rest is a diffuse body.
 * The body color tints what passes, so it is not also the albedo of the
 * light that passes. A capture body has no one color, so its glass is clear.
 */
function glassBody(layers: FinishLayers, code: FinishLayerCode, { bodyColor, uniforms, axes, ...face }: GlassInputs): GlassBody {
  if (!layers.transmission) return { glass: null, diffuseBody: bodyColor }
  const transmission = chunkCode(code.transmission, 'transmission')
  const ownsBody = layers.body !== 'capture'
  const glass = transmission.transmittedLight({
    ...face,
    axes: axes ?? transmission.CAMERA_AXES,
    tint: ownsBody ? bodyColor : vec3(1),
    amount: uniforms.transmission,
    thickness: uniforms.thickness,
    dispersion: uniforms.dispersion,
    roughness: materialRoughness,
    ior: materialIOR,
    toEye: positionViewDirection,
  })
  return { glass, diffuseBody: ownsBody ? bodyColor.mul(float(1).sub(uniforms.transmission)) : bodyColor }
}

/** The lit body, premultiplied linear, with the light through any glass added where the capture is empty. */
function withGlass(lit: Node<'vec3'>, alpha: Node<'float'>, glass: Transmitted | null, uncovered: Node<'float'>): Node<'vec4'> {
  if (!glass) return vec4(lit, alpha)
  return vec4(lit.add(glass.light.mul(uncovered)), alpha.sub(glass.seeThrough.mul(uncovered)))
}

/**
 * The lit body, encoded, under the capture. Glass over an empty canvas is
 * translucent, so its body composites premultiplied, with the light through
 * the glass added to the reflections.
 */
function underPage(page: Node<'vec4'>, lit: Node<'vec3'>, glass: Transmitted | null, uncovered: Node<'float'>): Node<'vec4'> {
  if (!glass) {
    // SAFETY: as above, vec3 to vec3.
    const litBody = sRGBTransferOETF(lit.saturate()) as Node<'vec3'>
    return vec4(page.rgb.add(litBody.mul(uncovered)), 1)
  }
  const coverage = float(1).sub(glass.seeThrough)
  // SAFETY: as above, vec3 to vec3.
  const body = sRGBTransferOETF(lit.add(glass.light).div(max(coverage, float(1e-4))).saturate()) as Node<'vec3'>
  return vec4(page.rgb.add(body.mul(coverage).mul(uncovered)), page.a.add(coverage.mul(uncovered)))
}
