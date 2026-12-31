// Surface mesh material — the default material a Surface mesh draws its
// capture with, and the compile a slotted material can hold.
//
// The law: the corner mask is uniform-driven, so a radius change is a value
// write and never a rebuild; the output applies the mask as coverage to the
// capture's encoded, premultiplied colour (decisions.md #5). A held compile keeps the mesh out of the
// render path until its material is ready, and only before the first draw.
//
// Ownership: SurfaceMesh owns the radius uniforms and writes them in place;
// this module builds the material that reads them and counts the holds.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, type UniformNode } from 'three/webgpu'
import { Discard, Fn, diffuseColor, float, mix, positionLocal, step, texture as textureNode, uniform, uv, vec2, vec3 } from 'three/tsl'
import { ALPHA_DISCARD_FLOOR, CURRENT_CAPTURE_WAIT_MS, resolveRadii, type SurfaceChrome } from '@munari/core'
import { encodedOutput } from '../../lib/surfaceOutput'
import { applyCornerMask, surfaceRadiusMask } from '../../lib/surfaceRadius'
import { useSurfaceCompiled } from './surfaceCompile'
import { alphaCoversCard } from '../../lib/cornerCoverage'
import { cutsCorners, type SurfacePadDrawer } from './surfacePadDraw'

/** The corner radii and the mesh size, in CSS px, that the corner mask reads. */
export interface SurfaceRadiusUniforms {
  readonly radii: UniformNode<'vec4', THREE.Vector4>
  readonly size: UniformNode<'vec2', THREE.Vector2>
  /** 1 where the capture's alpha at the measured corners is the card's alone, 0 elsewhere (`alphaCoversCard`). */
  readonly carried: UniformNode<'float', number>
}

/**
 * The default material. The corner mask is uniform-driven: radii of zero
 * make it a no-op, so a radius change is a value write, never a rebuild.
 * The uniform nodes hold the presenter's own vectors, which are written in
 * place. The discard keeps clear corner fragments out of the depth buffer.
 * It is not `alphaTest`, which makes a node material reshape alpha under
 * the alpha-to-coverage this mesh turns on for rounded opaque corners.
 * The discard sits in `opacityNode`. Placed in `outputNode`, it let the
 * empty texel row under a 184.5 px slot at device scale 2 draw opaque
 * black (gate:handoff-fidelity fixture/root/offset-half, 680 px at Δ255,
 * 2026-12-05).
 * The capture is already premultiplied and encoded, so the output applies
 * the mask to it as coverage and returns it through `encodedOutput`:
 * Three's own premultiply would multiply it by alpha a second time, and a
 * half-transparent white pixel would land at 64 where the page shows 128
 * (measured 2026-10-08, on main's WebGLRenderer too).
 * `premultipliedAlpha` stays on for the premultiplied blend.
 *
 * A blended flat plane that cuts no corners also draws the pad around the
 * box, where the capture holds the root's outline and outer shadow: the
 * plane grows by the store over the box, and its uv runs past 0..1 into the
 * pad. A plane that cuts corners draws the box alone, because a cut inside
 * the box beside the pad's ink notches an outer shadow at every corner. A
 * slab, or a plane on authored geometry, draws the box, with outer ink cut
 * off at the corners.
 */
export function useDefaultSurfaceMaterial(
  { size, radii }: SurfaceRadiusUniforms,
  /** 1 where the default material cuts the corners, 0 where it draws the capture's own. */
  cut: UniformNode<'float', number>,
  texture: THREE.Texture | null,
  alpha: 'opaque' | 'source',
  flat: boolean,
  displayGrid: THREE.Vector4,
): MeshBasicNodeMaterial {
  const [capture] = useState(() => textureNode(new THREE.Texture()))
  // The box's share of the store on each axis, `texture.repeat` itself.
  const [boxShare] = useState(() => uniform(new THREE.Vector2(1, 1)))
  const material = useMemo(() => {
    const created = new MeshBasicNodeMaterial({ premultipliedAlpha: true })
    const share = mix(boxShare, vec2(1, 1), cut)
    created.positionNode = vec3(positionLocal.xy.div(share), positionLocal.z)
    const at = uv().sub(0.5).div(share).add(0.5)
    // A source can also feed a tilted mesh. Keep nearest sampling local to this draw.
    const grid = uniform(displayGrid)
    const correction = vec2(0.5).sub(at.mul(grid.xy).fract()).mul(grid.zw)
    created.colorNode = capture.sample(at.add(correction))
    // The mask's derivatives need every fragment of a quad to run them, so
    // the pad takes full coverage through max, not a select around the mask.
    const off = at.sub(0.5).abs()
    const mask = surfaceRadiusMask(at, size, radii).max(step(0.5, off.x.max(off.y))).max(cut.oneMinus())
    const covered = applyCornerMask(diffuseColor, mask)
    created.opacityNode = Fn(() => {
      Discard(covered.a.lessThan(ALPHA_DISCARD_FLOOR))
      return float(1)
    })()
    created.outputNode = encodedOutput(covered)
    return created
  }, [size, radii, cut, capture, boxShare, displayGrid])
  useEffect(() => () => material.dispose(), [material])
  useLayoutEffect(() => {
    if (texture) material.map = capture.value = texture
    boxShare.value = texture && flat && alpha === 'source' ? texture.repeat : new THREE.Vector2(1, 1)
    if (material.transparent !== (alpha === 'source')) {
      material.transparent = alpha === 'source'
      // Blended, it writes no depth, as the finish does: a clear corner
      // texel that wrote depth would cut a later transparent draw behind it.
      material.depthWrite = alpha !== 'source'
      material.needsUpdate = true
    }
  }, [material, texture, alpha, flat, capture, boxShare])
  return material
}

/** As long as a lift waits for a current capture. */
const LONGEST_EFFECT_HOLD_MS = CURRENT_CAPTURE_WAIT_MS

const counter = (set: Dispatch<SetStateAction<number>>) => () => {
  set((count) => count + 1)
  return () => set((count) => count - 1)
}

/**
 * The presenter's compile and first draw, which the material slot can hold
 * (SurfaceMaterialValue.hold and holdDraw). The finish material holds the
 * compile for its environment bake. The pad mesh holds only the draw, so the
 * content's pipelines build beside the pad's. A hold placed after the first
 * draw does not take the mesh out of the render path again. `materialFailed`
 * is true while the slot reports a material that cannot be built
 * (SurfaceMaterialValue.fail). An effect holds the draw through
 * `holdDraw`, and all of them together for LONGEST_EFFECT_HOLD_MS from
 * the moment the content could draw. An effect that comes later fades in.
 */
export function useHeldCompile(mesh: THREE.Mesh | null) {
  const [compileHolds, setCompileHolds] = useState(0)
  const [drawHolds, setDrawHolds] = useState(0)
  const [effectHolds, setEffectHolds] = useState(0)
  const [effectsAreLate, setEffectsAreLate] = useState(false)
  const [failures, setFailures] = useState(0)
  const drewOnce = useRef(false)
  const built = useSurfaceCompiled(compileHolds > 0 && !drewOnce.current ? null : mesh)
  const waitsForEffects = built && drawHolds === 0 && effectHolds > 0 && !effectsAreLate && !drewOnce.current
  const compiled = built && (drewOnce.current || (drawHolds === 0 && !waitsForEffects))
  useEffect(() => {
    if (!waitsForEffects) return
    const timer = setTimeout(() => setEffectsAreLate(true), LONGEST_EFFECT_HOLD_MS)
    return () => clearTimeout(timer)
  }, [waitsForEffects])
  useEffect(() => {
    if (compiled) drewOnce.current = true
  }, [compiled])
  const holds = useMemo(() => ({ hold: counter(setCompileHolds), holdDraw: counter(setDrawHolds), fail: counter(setFailures) }), [])
  const [holdDraw] = useState(() => counter(setEffectHolds))
  return { compiled, holds, holdDraw, materialFailed: failures > 0 }
}

/**
 * The presenter's corner radii, written in place into uniforms that keep
 * their identity, plus the ref its hit region reads.
 */
export function useSurfaceMeshRadius(
  { radius, alpha, flat }: SurfacePadDrawer,
  width: number,
  height: number,
  chrome: SurfaceChrome | null | undefined,
  materialRef: RefObject<THREE.Material | null>,
) {
  const radiiRef = useRef<[number, number, number, number]>([0, 0, 0, 0])
  const [uniforms] = useState<SurfaceRadiusUniforms>(() => ({
    radii: uniform(new THREE.Vector4(0, 0, 0, 0)),
    size: uniform(new THREE.Vector2(width, height)),
    carried: uniform(0),
  }))
  const [cut] = useState(() => uniform(0))
  // Authored radii apply immediately; `'auto'` wears whatever the element's
  // own computed `border-radius` measured. Every material reads these radii.
  useEffect(() => {
    uniforms.size.value.set(width, height)
    const corners = Array.isArray(radius) ? radius : [radius, radius, radius, radius]
    // SAFETY: four corners either way — the authored tuple, or one number
    // written to all four — so the map yields exactly four strings. `map`
    // is what cannot carry that length across.
    const lengths = corners.map((r) => `${r}px`) as [string, string, string, string]
    const next: [number, number, number, number] =
      radius === 'auto' ? (chrome?.radii ?? [0, 0, 0, 0]) : resolveRadii(lengths, width, height)
    radiiRef.current = next
    uniforms.radii.value.fromArray(next)
    cut.value = cutsCorners({ radius, alpha, flat }, next, chrome) ? 1 : 0
    uniforms.carried.value = radius === 'auto' && alphaCoversCard(chrome) ? 1 : 0
    const mat = materialRef.current
    if (mat) {
      // MSAA dithers the analytic edge smooth where plain discard would
      // alias it. Transparent surfaces get the same mask through ordinary
      // alpha blending instead.
      const wantA2C = !mat.transparent && next.some((r) => r > 0)
      if (mat.alphaToCoverage !== wantA2C) {
        mat.alphaToCoverage = wantA2C
        mat.needsUpdate = true
      }
    }
  }, [radius, width, height, chrome, alpha, flat, uniforms, cut, materialRef])
  return { radii: radiiRef, uniforms, cut }
}
