// Edge light materials — the shaders that draw the key light's image along a
// Surface's rounded outline in the three.js scene.
//
// The law: every point is lit as the nearest point of the outline is, so the
// light turns a corner with the outline. Round a corner the answer mixes the
// two sides that meet there, each with its own fixed direction, by the
// squares of the outward direction, which sum to 1 and turn smoothly along
// the arc. Lit by the arc's own direction instead, one point of it faces the
// light and draws a ray. Lit by its own position, a point outside the corner
// falls out of both sides' light, and four cards that meet show a dark cross.
//
// Both blend encoded color as a screen: they brighten what the canvas holds,
// and their alpha is their brightest channel, so over an empty canvas they
// stay valid premultiplied color on the page. Light adds in linear light,
// which no blend of encoded color does, so the line screens by the share that
// takes the captured color to where the linear sum would. A material that
// draws another color under it gets the same share.
//
// Ownership: SurfaceEdgeLightMeshes.tsx builds both materials and draws them;
// `@munari/core` owns the look, which the /gpu shaders
// (packages/cli/src/edgeLight/) read too; cardOutline.ts the outline;
// edgeLightPageCuts.ts what stops the glow.

import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node, type UniformNode } from 'three/webgpu'
import { Discard, exp, float, Fn, max, min, positionLocal, select, sign, smoothstep, texture as textureNode, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'

import { EDGE_LOOK } from '@munari/core'
import { decodeSurfaceColor, encodedOutput, encodeSurfaceColor } from '../../lib/surfaceOutput'
import { surfaceRadiusMask } from '../../lib/surfaceRadius'
import { cardOutline } from './cardOutline'
import { createEdgeLightPageCuts, type EdgeLightPageCuts, type PageCutSources } from './edgeLightPageCuts'
import { screenNoise } from './screenNoise'

// One 8-bit level: what a dither has to spread to hide a slow glow's bands.
const LEVEL = 1 / 255

// ── the light ──────────────────────────────────────────────────────────

export function createEdgeLightUniforms() {
  return {
    /** The key over the card, CSS px from its center, y down. */
    light: uniform(new THREE.Vector2()),
    /** The key's `brightness`. */
    power: uniform(0),
    /** Linear light. */
    color: uniform(new THREE.Color(0, 0, 0)),
    line: uniform(0),
    outerGlow: uniform(0),
    innerGlow: uniform(0),
    highlightLength: uniform(1),
  }
}
type EdgeLightUniforms = ReturnType<typeof createEdgeLightUniforms>

function edgeShine(at: Node<'vec2'>, half: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms) {
  const drawn = cardOutline(at, half, radii, float(0))
  /** The outline with no corner sharper than the mix's. */
  const soft = cardOutline(at, half, radii, min(float(EDGE_LOOK.leastMixRadius), min(half.x, half.y)))
  const toOutline = select(drawn.distance.lessThan(0), soft.outward.mul(soft.distance), drawn.outward.mul(drawn.distance))
  const toward = key.light.sub(at.sub(toOutline)).toVar()
  const image = (along: Node<'float'>, across: Node<'float'>, facing: Node<'float'>) => {
    const a = along.div(max(key.highlightLength.mul(0.5), float(1)))
    const b = across.div(EDGE_LOOK.highlightReach)
    return exp(a.mul(a).negate()).div(b.mul(b).add(1)).mul(facing.mul(0.3).add(0.7))
  }
  const upright = image(toward.y, toward.x, sign(soft.outward.x).mul(EDGE_LOOK.leanX)).mul(soft.outward.x.mul(soft.outward.x))
  const level = image(toward.x, toward.y, sign(soft.outward.y).mul(EDGE_LOOK.leanY)).mul(soft.outward.y.mul(soft.outward.y))
  const direct = key.light.sub(at)
  const wash = float(1).div(direct.dot(direct).div(EDGE_LOOK.washReach * EDGE_LOOK.washReach).add(1))
  return {
    distance: drawn.distance,
    softDistance: soft.distance,
    /** The key's own image in the edge. */
    highlight: upright.add(level).mul(key.power).toVar(),
    /** The key's soft fall over the whole edge. */
    wash: wash.mul(key.power),
  }
}

/** The line and the inner glow, linear light. */
function lightOnFace(at: Node<'vec2'>, half: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms): Node<'vec3'> {
  const { distance, softDistance, highlight, wash } = edgeShine(at, half, radii, key)
  const onLine = float(1).sub(smoothstep(EDGE_LOOK.lineSolid, EDGE_LOOK.lineFaded, distance.add(EDGE_LOOK.lineInset).abs()))
  const line = onLine.mul(wash.mul(EDGE_LOOK.lineWash).add(highlight.mul(EDGE_LOOK.lineHighlight)).add(key.power.mul(EDGE_LOOK.lineFloor))).mul(key.line)
  const inside = exp(softDistance.min(0).div(EDGE_LOOK.innerFall)).mul(smoothstep(-EDGE_LOOK.leastMixRadius, -EDGE_LOOK.innerFall, softDistance))
  return key.color.mul(line.add(inside.mul(highlight).mul(EDGE_LOOK.innerStrength).mul(key.innerGlow)))
}

// ── the two materials ──────────────────────────────────────────────────

interface EdgeMaterial {
  readonly material: MeshBasicNodeMaterial
  /** The content's opacity in a pass it draws color in, 0 in any other. */
  readonly shown: UniformNode<'float', number>
}

/** `depthSide` is 1 to stand toward the camera from the coplanar content and -1 to stand behind it. */
function screenMaterial(depthSide: 1 | -1, reversedDepth: boolean): MeshBasicNodeMaterial {
  // A reversed depth buffer, where nearer is larger, needs the opposite sign
  // (surfacePadMaterial.ts).
  const offset = reversedDepth ? depthSide : -depthSide
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcColorFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true,
    polygonOffsetFactor: offset,
    polygonOffsetUnits: offset,
  })
  // An override pass's material would draw the whole plane as solid geometry.
  material.allowOverride = false
  return material
}

interface GlowMaterial extends EdgeMaterial {
  readonly pageCuts: EdgeLightPageCuts
}

export function createGlowMaterial(size: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms, reversedDepth: boolean, page: PageCutSources): GlowMaterial {
  const pageCuts = createEdgeLightPageCuts(page)
  const shown = uniform(0)
  const material = screenMaterial(-1, reversedDepth)
  const grown = size.add(EDGE_LOOK.outerReach * 2)
  material.positionNode = vec3(positionLocal.xy.mul(grown.div(size)), positionLocal.z)
  const plane = uv().sub(0.5).mul(grown)
  const at = vec2(plane.x, plane.y.negate())
  material.outputNode = Fn(() => {
    const { distance, highlight } = edgeShine(at, size.mul(0.5), radii, key)
    const away = max(distance, float(0))
    const falloff = exp(away.div(-EDGE_LOOK.outerNearFall)).mul(EDGE_LOOK.outerNear).add(exp(away.div(-EDGE_LOOK.outerFarFall)).mul(EDGE_LOOK.outerFar))
    const ends = float(1).sub(smoothstep(EDGE_LOOK.outerFadeFrom, EDGE_LOOK.outerReach, away)).mul(smoothstep(-1.5, -0.5, distance))
    const light = key.color.mul(highlight.mul(highlight).mul(falloff).mul(ends).mul(key.outerGlow).mul(shown)).saturate()
    const encoded = encodeSurfaceColor(vec4(light, 1)).rgb
    const brightest = max(encoded.r, max(encoded.g, encoded.b)).toVar()
    Discard(brightest.lessThan(LEVEL / 4))
    const left = brightest.mul(pageCuts.left()).toVar()
    Discard(left.lessThan(LEVEL / 4))
    const dither = screenNoise().sub(0.5).mul(LEVEL).mul(smoothstep(0, LEVEL * 2, left))
    const alpha = left.add(dither).clamp(0, 1)
    return encodedOutput(vec4(encoded.mul(alpha.div(brightest)), alpha))
  })()
  return { material, shown, pageCuts }
}

interface FaceMaterial extends EdgeMaterial {
  /** Sample `capture`, which a resize replaces. */
  show(capture: THREE.Texture): void
  /** The color the content draws where the capture is clear. */
  readonly body: UniformNode<'color', THREE.Color>
}

export function createFaceMaterial(capture: THREE.Texture, size: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms, reversedDepth: boolean): FaceMaterial {
  const shown = uniform(0)
  const body = uniform(new THREE.Color(0, 0, 0))
  const map = textureNode(capture)
  const material = screenMaterial(1, reversedDepth)
  const box = uv()
  const at = vec2(box.x.sub(0.5), float(0.5).sub(box.y)).mul(size)
  material.outputNode = Fn(() => {
    // Before the discard, which would leave the mask's derivatives undefined.
    const mask = surfaceRadiusMask(box, size, radii).toVar()
    // SAFETY: a texture sample is a vec4; three's types return a bare Node.
    const sample = (map.sample(box) as Node<'vec4'>).toVar()
    const light = lightOnFace(at, size.mul(0.5), radii, key).toVar()
    const under = sample.rgb.add(encodeSurfaceColor(vec4(body, 1)).rgb.mul(sample.a.oneMinus())).min(1).toVar()
    const lit = encodeSurfaceColor(vec4(decodeSurfaceColor(vec4(under, 1)).rgb.add(light).min(1), 1)).rgb
    const share = lit.sub(under).div(under.oneMinus().max(LEVEL)).clamp(0, 1).mul(mask).mul(shown).toVar()
    const brightest = max(share.r, max(share.g, share.b)).toVar()
    Discard(brightest.lessThan(LEVEL / 4))
    return encodedOutput(vec4(share, brightest))
  })()
  return { material, shown, body, show(next) { map.value = next } }
}
