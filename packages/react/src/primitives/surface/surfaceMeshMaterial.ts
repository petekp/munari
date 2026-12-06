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

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, type UniformNode } from 'three/webgpu'
import { Discard, Fn, diffuseColor, float, uniform, uv } from 'three/tsl'
import { resolveRadii } from '@munari/core'
import type { SurfaceRadius } from './SurfaceMesh'
import { encodedOutput } from '../../lib/surfaceOutput'
import { applyCornerMask, surfaceRadiusMask } from '../../lib/surfaceRadius'
import { useSurfaceCompiled } from './surfaceCompile'

/** The corner radii and the mesh size, in CSS px, that the corner mask reads. */
export interface SurfaceRadiusUniforms {
  readonly radii: UniformNode<'vec4', THREE.Vector4>
  readonly size: UniformNode<'vec2', THREE.Vector2>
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
 */
export function useDefaultSurfaceMaterial(
  { size, radii }: SurfaceRadiusUniforms,
  texture: THREE.Texture | null,
  alpha: 'opaque' | 'source',
): MeshBasicNodeMaterial {
  const material = useMemo(() => {
    const created = new MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true })
    const mask = surfaceRadiusMask(
      uv(),
      size,
      radii,
    )
    const covered = applyCornerMask(diffuseColor, mask)
    created.opacityNode = Fn(() => {
      Discard(covered.a.lessThan(0.004))
      return float(1)
    })()
    created.outputNode = encodedOutput(covered)
    return created
  }, [size, radii])
  useEffect(() => () => material.dispose(), [material])
  useLayoutEffect(() => {
    if (texture) material.map = texture
    if (material.transparent !== (alpha === 'source')) {
      material.transparent = alpha === 'source'
      // Blended, it writes no depth, as the finish does: a clear corner
      // texel that wrote depth would cut a later transparent draw behind it.
      material.depthWrite = alpha !== 'source'
      material.needsUpdate = true
    }
  }, [material, texture, alpha])
  return material
}

/**
 * The presenter's compile, which a material can hold until it is ready to
 * draw (SurfaceMaterialValue.hold): the finish material holds it for its
 * environment bake. A hold placed after the first draw does not take the
 * mesh out of the render path again.
 */
export function useHeldCompile(mesh: THREE.Mesh | null) {
  const [holds, setHolds] = useState(0)
  const drewOnce = useRef(false)
  const compiled = useSurfaceCompiled(holds > 0 && !drewOnce.current ? null : mesh)
  useEffect(() => {
    if (compiled) drewOnce.current = true
  }, [compiled])
  const hold = useCallback(() => {
    setHolds((count) => count + 1)
    return () => setHolds((count) => count - 1)
  }, [])
  return { compiled, hold }
}

/**
 * The presenter's corner radii, written in place into uniforms that keep
 * their identity, plus the ref its hit region reads.
 */
export function useSurfaceMeshRadius(
  radius: SurfaceRadius,
  width: number,
  height: number,
  chromeRadii: [number, number, number, number] | undefined,
  materialRef: RefObject<THREE.Material | null>,
) {
  const radiiRef = useRef<[number, number, number, number]>([0, 0, 0, 0])
  const [uniforms] = useState<SurfaceRadiusUniforms>(() => ({
    radii: uniform(new THREE.Vector4(0, 0, 0, 0)),
    size: uniform(new THREE.Vector2(width, height)),
  }))
  // Authored radii apply immediately; `'auto'` wears whatever the element's
  // own computed `border-radius` measured. The radius cannot come from
  // texture alpha: the authoring contract puts the app background on the
  // content root, so the region outside a rounded corner is opaquely
  // PAINTED — measured at 255,255,255,255 under a 14px-radius card.
  useEffect(() => {
    uniforms.size.value.set(width, height)
    const corners = Array.isArray(radius) ? radius : [radius, radius, radius, radius]
    // SAFETY: four corners either way — the authored tuple, or one number
    // written to all four — so the map yields exactly four strings. `map`
    // is what cannot carry that length across.
    const lengths = corners.map((r) => `${r}px`) as [string, string, string, string]
    const next: [number, number, number, number] =
      radius === 'auto' ? (chromeRadii ?? [0, 0, 0, 0]) : resolveRadii(lengths, width, height)
    radiiRef.current = next
    uniforms.radii.value.set(next[0], next[1], next[2], next[3])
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
  }, [radius, width, height, chromeRadii, uniforms, materialRef])
  return { radii: radiiRef, uniforms }
}
