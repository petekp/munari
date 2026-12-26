// Finish edge light — the key light's image along a card's rounded outline: a
// bright line on it, a glow just inside it and a glow on what is behind it.
//
// The law: every point is lit as the nearest point of the outline is, so the
// light turns a corner with the outline. Round a corner the answer mixes the
// two sides that meet there, each with its own fixed direction, by the
// squares of the outward direction, which sum to 1 and turn smoothly along
// the arc. Lit by the arc's own direction instead, one point of it faces the
// light and draws a ray. Lit by its own position, a point outside the corner
// falls out of both sides' light, and four cards that meet show a dark cross.
//
// The line and the inner glow are part of the finish material, under unlit
// text. The outer glow falls outside the card's box, so a second mesh draws
// it. It draws before every card of its card's render order, so it lights the
// ground and never a neighbour's face, where it would cost the text contrast.
// It ends by distance from the outline, so its limit is as round as the card.
//
// The glow is drawn as a screen blend of encoded color: it brightens what the
// canvas already holds, and its alpha is its brightest channel, so over an
// empty canvas it stays valid premultiplied color on the page.
//
// Ownership: SurfaceFinishMaterial.tsx writes the uniforms and mounts the
// glow; finishNodes.ts owns the outline maths and hands it in. This is a
// layer's chunk (finishLayerCode.ts), so it imports no canvas module.

import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node, type UniformNode } from 'three/webgpu'
import { Discard, exp, float, Fn, max, min, positionLocal, screenCoordinate, select, sign, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl'

import { encodeSurfaceColor, encodedOutput } from '../../lib/surfaceOutput'
import type { cardOutline } from './finishNodes'
import { latticeHash } from './finishNoise'
import type { EdgeLightUniforms } from './finishUniforms'
import type { SurfaceMaterialValue } from './surfaceContext'
import type { useSurfaceCompiled } from './surfaceCompiled'

// The look approved by eye on 2026-12-25, in CSS px and linear light.
const HIGHLIGHT_REACH_PX = 200
const WASH_REACH_PX = 330
// A corner sharper than this mixes its two sides as if it were this round, so
// the mix does not turn at a crease along the corner's diagonal.
const LEAST_MIX_RADIUS_PX = 14
// Past this the outer glow is under one 8-bit level at default strength.
const GLOW_REACH_PX = 96
const GLOW_FADE_FROM_PX = 40
// One 8-bit level: what a dither has to spread to hide a slow glow's bands.
const LEVEL = 1 / 255

interface EdgeShine {
  readonly distance: Node<'float'>
  /** Distance to the outline with no corner sharper than the mix's. */
  readonly softDistance: Node<'float'>
  /** The key's own image in the edge. */
  readonly highlight: Node<'float'>
  /** The key's soft fall over the whole edge. */
  readonly wash: Node<'float'>
}

function edgeShine(at: Node<'vec2'>, half: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms, outlineOf: typeof cardOutline): EdgeShine {
  const drawn = outlineOf(at, half, radii, float(0))
  const soft = outlineOf(at, half, radii, min(float(LEAST_MIX_RADIUS_PX), min(half.x, half.y)))
  const toOutline = select(drawn.distance.lessThan(0), soft.outward.mul(soft.distance), drawn.outward.mul(drawn.distance))
  const toward = key.light.sub(at.sub(toOutline)).toVar()
  const image = (along: Node<'float'>, across: Node<'float'>, facing: Node<'float'>) => {
    const a = along.div(max(key.highlightLength.mul(0.5), float(1)))
    const b = across.div(HIGHLIGHT_REACH_PX)
    return exp(a.mul(a).negate()).div(b.mul(b).add(1)).mul(facing.mul(0.3).add(0.7))
  }
  // The key hangs above and to the left, so the sides that face it shine most.
  const upright = image(toward.y, toward.x, sign(soft.outward.x).mul(-0.42)).mul(soft.outward.x.mul(soft.outward.x))
  const level = image(toward.x, toward.y, sign(soft.outward.y).mul(-0.9)).mul(soft.outward.y.mul(soft.outward.y))
  const direct = key.light.sub(at)
  const wash = float(1).div(direct.dot(direct).div(WASH_REACH_PX * WASH_REACH_PX).add(1))
  return { distance: drawn.distance, softDistance: soft.distance, highlight: upright.add(level).mul(key.power).toVar(), wash: wash.mul(key.power) }
}

/** The line and the inner glow, linear light, to add to the lit body. `at` is CSS px from the card's center, y down. */
export function edgeLightOnCard(at: Node<'vec2'>, half: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms, outlineOf: typeof cardOutline): Node<'vec3'> {
  const { distance, softDistance, highlight, wash } = edgeShine(at, half, radii, key, outlineOf)
  const onLine = float(1).sub(smoothstep(0.35, 1.35, distance.add(0.8).abs()))
  const line = onLine.mul(wash.mul(0.065).add(highlight.mul(0.95)).add(0.022)).mul(key.line)
  const inner = exp(softDistance.min(0).div(5)).mul(smoothstep(-LEAST_MIX_RADIUS_PX, -5, softDistance)).mul(highlight).mul(0.075).mul(key.innerGlow)
  return key.color.mul(line.add(inner))
}

interface GlowMaterial {
  readonly material: MeshBasicNodeMaterial
  /** 1 in a pass the card draws color in, 0 in any other. */
  readonly shown: UniformNode<'float', number>
}

function createGlowMaterial(size: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms, outlineOf: typeof cardOutline, reversedDepth: boolean): GlowMaterial {
  const shown = uniform(0)
  // Behind a coplanar card that writes depth. A reversed depth buffer, where
  // nearer is larger, needs the opposite sign (surfacePadMaterial.ts).
  const awayFromCamera = reversedDepth ? -1 : 1
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcColorFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true,
    polygonOffsetFactor: awayFromCamera,
    polygonOffsetUnits: awayFromCamera,
  })
  // An override pass's material would draw the whole plane as solid geometry.
  material.allowOverride = false
  const grown = size.add(GLOW_REACH_PX * 2)
  material.positionNode = vec3(positionLocal.xy.mul(grown.div(size)), positionLocal.z)
  const at = uv().sub(0.5).mul(grown)
  material.outputNode = Fn(() => {
    const { distance, highlight } = edgeShine(vec3(at.x, at.y.negate(), 0).xy, size.mul(0.5), radii, key, outlineOf)
    const away = max(distance, float(0))
    const falloff = exp(away.div(-5)).mul(0.2).add(exp(away.div(-20)).mul(0.035))
    const ends = float(1).sub(smoothstep(GLOW_FADE_FROM_PX, GLOW_REACH_PX, away)).mul(smoothstep(-1.5, -0.5, distance))
    const light = key.color.mul(highlight.mul(highlight).mul(falloff).mul(ends).mul(key.outerGlow).mul(shown)).saturate()
    const encoded = encodeSurfaceColor(vec4(light, 1)).rgb
    const brightest = max(encoded.r, max(encoded.g, encoded.b)).toVar()
    Discard(brightest.lessThan(LEVEL / 4))
    const dither = latticeHash(screenCoordinate.xy.floor()).sub(0.5).mul(LEVEL).mul(smoothstep(0, LEVEL * 2, brightest))
    const alpha = brightest.add(dither).clamp(0, 1)
    return encodedOutput(vec4(encoded.mul(alpha.div(brightest)), alpha))
  })()
  return { material, shown }
}

interface EdgeGlowProps {
  readonly slot: SurfaceMaterialValue
  readonly edgeLight: EdgeLightUniforms
  readonly outlineOf: typeof cardOutline
  readonly useCompiled: typeof useSurfaceCompiled
}

const noRays: THREE.Object3D['raycast'] = () => {}

/** The outer glow of the flat `Surface.Mesh` this mounts in. */
export function EdgeGlow({ slot, edgeLight, outlineOf, useCompiled }: EdgeGlowProps) {
  const { size, radii, holdDraw, drawsColor } = slot
  const reversedDepth = useThree(({ gl }) => 'reversedDepthBuffer' in gl && gl.reversedDepthBuffer === true)
  const glow = useMemo(() => createGlowMaterial(size, radii, edgeLight, outlineOf, reversedDepth), [size, radii, edgeLight, outlineOf, reversedDepth])
  useEffect(() => () => glow.material.dispose(), [glow])
  // Not a Group: three sorts by the nearest Group's render order first, and
  // the glow has to sort against the cards.
  const [anchor, setAnchor] = useState<THREE.Object3D | null>(null)
  const [mesh, setMesh] = useState<THREE.Mesh | null>(null)
  useLayoutEffect(() => {
    if (!anchor) return
    const created = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glow.material)
    created.raycast = noRays
    created.visible = false
    // Its vertices are moved past the bounds three culls by, and it can show
    // while its card is out of view.
    created.frustumCulled = false
    // Before the card in the draw, so it asks what the card is about to do.
    created.onBeforeRender = () => { glow.shown.value = drawsColor() ? 1 : 0 }
    anchor.add(created)
    setMesh(created)
    return () => {
      anchor.remove(created)
      created.geometry.dispose()
    }
  }, [anchor, glow, drawsColor])
  const compiled = useCompiled(mesh)
  useLayoutEffect(() => (compiled ? undefined : holdDraw()), [compiled, holdDraw])
  const follow = () => {
    const card = anchor?.parent
    if (!mesh || !card) return
    mesh.visible = compiled
    // Under every card of this order and over a ground one whole order below.
    mesh.renderOrder = card.renderOrder - 0.5
    mesh.layers.mask = card.layers.mask
  }
  useLayoutEffect(follow)
  useFrame(follow)
  return <object3D ref={setAnchor} />
}
