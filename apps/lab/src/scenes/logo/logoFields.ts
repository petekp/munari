// The blur pyramid behind the material shader (logoNodes): each lifted
// letter carries three PRE-BLURRED copies of its own live texture — a
// fine field at 1/4 of the CSS box, a coarse field at 1/16, and a halo
// field at 1/32 — and the shader reads geometry (shoulder, pillow,
// thickness, halo) from those instead of point-sampling the raw mask.
// A handful of taps at a wide radius does not blur, it copies (the
// ghost-trail screenshots, 2026-08-14); a real downsample chain is
// band-limited by construction, and hardware bilinear over the small
// targets hands the shader smooth gradients everywhere.
//
// Two deliberate choices:
//   · sizes ride the CSS box, not the texture — a LOD tier swap changes
//     the source, never the fields, so the substance look is identical
//     on every tier;
//   · values stay premultiplied and linear end to end (decisions.md #5)
//     — render targets are storage, not screen, so the blit pass writes
//     raw values and the renderer applies no output transform to them.
//
// The passes run inside the material's own frame write, only on frames
// that use the fields (light, relief or extrusion above zero on a
// non-ink material) — a parked or cooled letter costs nothing, which
// keeps the idle-zero stance intact.

import * as THREE from 'three'
import type { MeshBasicNodeMaterial, Node, TextureNode, UniformNode, WebGPURenderer } from 'three/webgpu'
import { texture, uniform, mix, uv, vec2 } from 'three/tsl'
import { decodeSurfaceColor } from '@petepetrash/munari'
import { passMaterial, prebuildPipelines } from '@petepetrash/munari/advanced'
import { sample } from './logoNodes'
import { readTargetRows } from '../../lib/passTargets'

/** Downsample factors of the fields, relative to the CSS box. Fine
 *  sets the edge-shoulder scale (~4px blur, gradients spanning ~8px);
 *  coarse the pillow scale (~16px footprint, gradients spanning ~32px)
 *  — the pair the MATERIAL_PARAMS weights blend between. Halo is the
 *  glow's skirt (~64px of falloff): height and slope never read it,
 *  only the emissive halo does, because a glow that ends at the coarse
 *  field's ~32px support edge ends visibly — light has no edges. */
export const FIELD_DS = { fine: 4, coarse: 16, halo: 32 }

/** The blit pass's material and the values each hop writes. */
export interface DownPass {
  readonly material: MeshBasicNodeMaterial
  readonly src: TextureNode
  readonly srcTexel: UniformNode<'vec2', THREE.Vector2>
  readonly spread: UniformNode<'float', number>
  readonly srcEncoded: UniformNode<'float', number>
}

/** One 3×3 tent-filtered downsample hop. Two hops (texture → 1/4 →
 *  1/16) give the two height fields; `spread` widens the taps so a 4×
 *  stride leaves no source texel uncovered. Values stay premultiplied
 *  and linear: the renderer applies no output transform to a render
 *  target, and these targets are storage, not screen. */
export function createDownPass(src: TextureNode): DownPass {
  const srcTexel = uniform(new THREE.Vector2(1e-3, 1e-3))
  const spread = uniform(2)
  const srcEncoded = uniform(0)
  const material = passMaterial({ blending: THREE.NoBlending })
  const at = uv()
  const o = srcTexel.mul(spread)
  const tap = (p: Node<'vec2'>) => {
    const s = sample(src, p)
    return mix(s, decodeSurfaceColor(s), srcEncoded)
  }
  material.outputNode = tap(at)
    .mul(0.25)
    .add(
      tap(at.add(vec2(o.x, 0)))
        .add(tap(at.sub(vec2(o.x, 0))))
        .add(tap(at.add(vec2(0, o.y))))
        .add(tap(at.sub(vec2(0, o.y))))
        .mul(0.125),
    )
    .add(
      tap(at.add(o))
        .add(tap(at.sub(o)))
        .add(tap(at.add(vec2(o.x, o.y.negate()))))
        .add(tap(at.add(vec2(o.x.negate(), o.y))))
        .mul(0.0625),
    )
  return { material, src, srcTexel, spread, srcEncoded }
}

// One shared blit rig per module (one canvas on this page): a
// matrix-free fullscreen quad and the tent-filter material. The pass's
// source node is built around the first source it is handed, and every
// hop writes its `value`.
let rig: {
  scene: THREE.Scene
  camera: THREE.Camera
  pass: DownPass
} | null = null

function ensureRig(src: THREE.Texture) {
  if (rig) return rig
  const pass = createDownPass(texture(src))
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), pass.material)
  mesh.frustumCulled = false
  const scene = new THREE.Scene()
  scene.add(mesh)
  // The quad ignores the camera's matrices, but WebGPURenderer calls
  // updateProjectionMatrix() on any camera it renders with, and the base
  // Camera has none.
  rig = { scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), pass }
  return rig
}

function makeTarget(w: number, h: number) {
  return new THREE.RenderTarget(w, h, {
    depthBuffer: false,
    magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  })
}

/** Pixel dimensions of a texture source. All this rig wants from one. */
export interface Raster {
  width: number
  height: number
}

/**
 * The texels that uv 0..1 covers when the texture is sampled through its
 * `repeat`: the capture's border box, where the store can hold a pad
 * around it (decisions.md #97).
 *
 * The one boundary parse behind the fields. three types `Texture.image` as
 * `any` because the source can be a canvas, a bitmap, a video element, or
 * the plain `{ width, height }` a render target carries. Every one of them
 * reports its pixel size, and a texture that reports none is not one this
 * rig can sample from.
 */
export function raster(src: THREE.Texture | null | undefined): Raster | null {
  if (!src) return null
  // SAFETY: the guard on the next line is the parse. Nothing downstream
  // reads the value until both dimensions come back as real pixels.
  const image = src.image as Raster | undefined
  if (!image || image.width <= 0 || image.height <= 0) return null
  return { width: image.width * src.repeat.x, height: image.height * src.repeat.y }
}

/** One run of the shared blit pass, from `src` of `size` texels into `target`. */
function hop(
  renderer: WebGPURenderer,
  src: THREE.Texture,
  size: Raster,
  encoded: 0 | 1,
  spread: number,
  target: THREE.RenderTarget,
): void {
  const { scene, camera, pass } = ensureRig(src)
  pass.src.value = src
  pass.srcEncoded.value = encoded
  pass.spread.value = spread
  pass.srcTexel.value.set(1 / size.width, 1 / size.height)
  renderer.setRenderTarget(target)
  renderer.render(scene, camera)
}

/**
 * Builds the blit pass ahead, so the first letter that blurs finds it built.
 *
 * three builds a pass that was never prepared with the blocking call, inside
 * the frame that first draws it. Here that frame came after the page let go
 * of the word, and an iPhone froze in it for 311-400 ms (2026-12-29).
 * Every hop wears one material and one target format, so one hop builds the
 * pass for all of them.
 */
export async function prebuildFieldPass(renderer: WebGPURenderer, src: THREE.Texture): Promise<void> {
  const target = makeTarget(1, 1)
  try {
    await prebuildPipelines(renderer, () => {
      const prev = renderer.getRenderTarget()
      hop(renderer, src, target, 1, 2, target)
      renderer.setRenderTarget(prev)
    })
  } finally {
    target.dispose()
  }
}

/** The blur pyramid of one letter. Owned by SceneLetter (sized off
 *  the capture box, remade only when the box itself reallocates) and
 *  refreshed by LetterMaterial on frames that use them. */
export class LetterFields {
  readonly fine: THREE.RenderTarget
  readonly coarse: THREE.RenderTarget
  readonly halo: THREE.RenderTarget

  constructor(boxW: number, boxH: number) {
    this.fine = makeTarget(
      Math.max(Math.round(boxW / FIELD_DS.fine), 8),
      Math.max(Math.round(boxH / FIELD_DS.fine), 8),
    )
    this.coarse = makeTarget(
      Math.max(Math.round(boxW / FIELD_DS.coarse), 4),
      Math.max(Math.round(boxH / FIELD_DS.coarse), 4),
    )
    this.halo = makeTarget(
      Math.max(Math.round(boxW / FIELD_DS.halo), 2),
      Math.max(Math.round(boxH / FIELD_DS.halo), 2),
    )
  }

  /** Three tent-filtered hops: src → fine → coarse → halo. Still ~6k
   *  texels total (the halo level is a quarter of the coarse one), so
   *  refreshing every lit frame (the twin's color keeps easing after a
   *  beat) is cheaper than deciding when not to. */
  update(renderer: WebGPURenderer, src: THREE.Texture) {
    const img = raster(src)
    if (!img) return
    const prev = renderer.getRenderTarget()
    hop(renderer, src, img, 1, 2, this.fine)
    hop(renderer, this.fine.texture, this.fine, 0, 2, this.coarse)
    // The last hop is a 2× stride, not 4× — spread 1 already covers
    // every source texel at that stride, and spread 2 would double-blur.
    hop(renderer, this.coarse.texture, this.coarse, 0, 1, this.halo)
    renderer.setRenderTarget(prev)
  }

  dispose() {
    this.fine.dispose()
    this.coarse.dispose()
    this.halo.dispose()
  }
}

// ── the outline readback ────────────────────────────────────────────────

/**
 * The letter's alpha, resampled to `w × h` and pulled back to the CPU
 * so the outline law can trace it: a fresh, tight `w × h` array, rows
 * from v = 0, the letter's bottom, which is the order `traceContour`
 * documents.
 *
 * It does not block. The render and the copy are queued before the
 * first await, so concurrent reads from several letters stay ordered;
 * what it costs is one extra pass, a GPU-to-CPU copy, and a target
 * allocated for this read alone — the result lands frames later. Still a
 * shape-change path, never a per-frame one.
 *
 * The blit is a tent filter at half the downsample stride, which is
 * what band-limits the alpha before it is traced: without it the
 * outline would inherit the source's own aliasing as permanent bumps in
 * the geometry.
 */
export async function readAlphaField(
  renderer: WebGPURenderer,
  src: THREE.Texture,
  w: number,
  h: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const img = raster(src)
  if (!img || w < 2 || h < 2) return null
  // Per read rather than shared: another letter's read at another size
  // would otherwise dispose the target this one is still copying from.
  const target = makeTarget(w, h)
  try {
    const prev = renderer.getRenderTarget()
    hop(renderer, src, img, 1, Math.max(1, img.width / w / 2), target)
    const rows = readTargetRows(renderer, target)
    // Restored before the await: the rest of this frame must not render
    // into the readback target.
    renderer.setRenderTarget(prev)
    const rgba = await rows
    const alpha = new Uint8Array(w * h)
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]
    return alpha
  } finally {
    target.dispose()
  }
}
