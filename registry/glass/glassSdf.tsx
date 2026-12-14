import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { SceneSurface, useSurfaceHandle, useSurfaceTexture, type RestClock } from '@petepetrash/munari'
import { surfaceManualPresenter, useSurfaceOutput, type DomPaintReceipt, type SurfaceManualPresenter } from '@petepetrash/munari/advanced'
import { createBlitMaterial, createGlassMaterial, createGlassSdfValues } from './glassSdfNodes'
import { GLASS_DEFAULTS, MAX_BLOBS, MAX_GLOWS, MAX_RECTS, MAX_RIPPLES, rippleRetirement, type GlassBlob, type GlassGlow, type GlassParams, type GlassRect, type GlassRipple } from './glassSdfTuning'

// The SDF glass path — the shared kit every glass panel builds on (beads,
// a morphing chat shell).
//
// `SdfGlassPanel` is a Surface that renders nothing of its own. Its quad
// has a zero-opacity material that writes no depth, and the compositor hides
// each panel's group during its one scene render per frame, so the quad never
// draws. It stays in the scene graph so pointer forwarding still raycasts a
// real quad with real UVs. `GlassSdfCompositor` produces the panel's pixels
// from its world matrix and DOM texture.

export { GLASS_DEFAULTS, MAX_BLOBS, MAX_GLOWS, MAX_RECTS, MAX_RIPPLES, type GlassBlob, type GlassGlow, type GlassParams, type GlassRect, type GlassRipple } from './glassSdfTuning'
export { sdRoundRect, sdRoundRectGrad } from './glassSdfContact'

interface SdfPanel {
  label: string
  /** The compositor's receipt for this panel's final screen draw. */
  presenter: SurfaceManualPresenter
  group: React.RefObject<THREE.Group | null>
  half: THREE.Vector2
  /** Where the DOM lands, in panel-local units: [cx, cy, hw, hh]. */
  inkRect: THREE.Vector4
  hasBase: boolean
  params: GlassParams
  blobs: GlassBlob[]
  rects: GlassRect[]
  ripples: GlassRipple[]
  glows: GlassGlow[]
  /** View-space z, refreshed each frame; the compositing order key. */
  depth: number
}

interface SdfStore {
  readonly panels: Map<string, SdfPanel>
  // Separate from the panel entry because child effects (`InkRegistrar`) run
  // before parent ones (`SdfGlassPanel`); joined by label at composite time.
  readonly ink: Map<string, THREE.Texture>
}

const storesByScene = new WeakMap<THREE.Scene, SdfStore>()
let activeStore: SdfStore | null = null

function storeForScene(scene: THREE.Scene): SdfStore {
  let store = storesByScene.get(scene)
  if (!store) {
    store = { panels: new Map(), ink: new Map() }
    storesByScene.set(scene, store)
  }
  activeStore = store
  return store
}

// Dev handle: `__glassInk.get('glass-card').image` exposes the parking canvas
// the compositor samples, separating UV bugs from rasterization bugs.
declare global {
  interface Window {
    __glassInk?: Map<string, THREE.Texture>
  }
}

export function sdfPanelParams(label: string) {
  return activeStore?.panels.get(label)?.params ?? null
}

export function sdfPanelLabels() {
  return activeStore ? [...activeStore.panels.keys()] : []
}

// ---- the panel ----------------------------------------------------------

// The DOM texture reaches the compositor through the material-slot seam, but
// it never touches a material here. Premultiplied because bilinear filtering
// of straight alpha bleeds the white of `bg-white/10` into every opaque boundary,
// and the compositor's `glass*(1-a) + rgb` is the shader spelling of
// One/OneMinusSrcAlpha.
function InkRegistrar({ label }: { label: string }) {
  const scene = useThree((s) => s.scene)
  const texture = useSurfaceTexture()
  useEffect(() => {
    if (!texture) return
    const { ink } = storeForScene(scene)
    texture.premultiplyAlpha = true
    texture.needsUpdate = true
    ink.set(label, texture)
    return () => {
      if (ink.get(label) === texture) ink.delete(label)
    }
  }, [scene, label, texture])
  return null
}

export interface SdfGlassPanelProps {
  label: string
  /**
   * CSS px; divided by `px` for world units. This is the DOM's size and the
   * raycast quad's size — and, unless `hasBase` is false, the field's base
   * rounded rect too.
   */
  width: number
  height: number
  px: number
  params?: Partial<GlassParams>
  /**
   * false = the base rect is NOT in the distance field; the panel's shape is
   * whatever its satellites are. The rect still frames the DOM and still
   * catches rays, so a panel can be a column of separate glass bubbles that
   * share one texture and one pointer target.
   */
  hasBase?: boolean
  /**
   * Coplanar circles merged into this panel's glass. Pass a STABLE array and
   * mutate its members per frame — see `OrbDrift` in the glass scene.
   */
  blobs?: GlassBlob[]
  /** Coplanar rounded rects, same stable-array-mutated-in-place contract. */
  rects?: GlassRect[]
  /** Contact ripples, same contract. */
  ripples?: GlassRipple[]
  /** Pointer strikes, same contract. */
  glows?: GlassGlow[]
  /** Passed through to the Surface — 'content' gates rays on painted pixels. */
  hitTest?: 'plane' | 'content'
  content: React.ReactNode
  position: [number, number, number]
  rotation?: [number, number, number]
}

export function SdfGlassPanel({
  label,
  width,
  height,
  px,
  params,
  hasBase = true,
  blobs,
  rects,
  ripples,
  glows,
  hitTest,
  content,
  position,
  rotation,
}: SdfGlassPanelProps) {
  const scene = useThree((s) => s.scene)
  const group = useRef<THREE.Group | null>(null)
  const surface = useSurfaceHandle(label)
  const presenter = useMemo(
    () => surfaceManualPresenter(surface, `sdf-compositor-${label}`),
    [label, surface],
  )
  useEffect(() => presenter.register(), [presenter])
  // One mutable params object per panel, created once and poked in place by
  // console knobs — `params` is an initial value.
  const live = useMemo(
    () => ({ ...GLASS_DEFAULTS, ...params }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  useEffect(() => {
    const { panels } = storeForScene(scene)
    const entry: SdfPanel = {
      label,
      presenter,
      group,
      half: new THREE.Vector2(width / px / 2, height / px / 2),
      inkRect: new THREE.Vector4(0, 0, width / px / 2, height / px / 2),
      hasBase,
      params: live,
      blobs: blobs ?? [],
      rects: rects ?? [],
      ripples: ripples ?? [],
      glows: glows ?? [],
      depth: 0,
    }
    panels.set(label, entry)
    return () => {
      if (panels.get(label) === entry) panels.delete(label)
    }
  }, [scene, label, presenter, width, height, px, hasBase, live, blobs, rects, ripples, glows])

  return (
    <group ref={group} position={position} rotation={rotation}>
      <SceneSurface.Root surface={surface}>
<SceneSurface.HTML size={[width, height]}>{content}</SceneSurface.HTML>
        <SceneSurface.Mesh
          name={label}
          presentation="manual"
          placement="manual"
          geometry={<planeGeometry args={[width / px, height / px]} />}
          material={<meshBasicMaterial transparent opacity={0} depthWrite={false} />}
          pointerEvents={hitTest === 'content' ? 'content' : 'geometry'}
        >
          <InkRegistrar label={label} />
        </SceneSurface.Mesh>
      </SceneSurface.Root>
    </group>
  )
}

// ---- the compositor -----------------------------------------------------
//
// Takes the render loop over (`useFrame` at priority 1 tells r3f to stop
// auto-rendering) and runs:
//
//   scene → sceneFbo (once, panels hidden, depth texture attached)
//   for each panel, far → near:  src → glass pass → dst,  swap
//   src → blit → screen (tone mapping + sRGB, the only such step)
//
// Cost is one scene render plus N full-screen passes, not one scene render
// per panel (glassSdfNodes.ts says why that mattered). The passes are pure fill: at 1× viewport, ~8 taps each.

// HalfFloat colour keeps the composite in linear light; depth texture and MSAA
// attach to the scene pass only.
function useTarget(
  w: number,
  h: number,
  opts: { depthType?: THREE.TextureDataType; samples?: number } = {},
) {
  const { depthType, samples = 0 } = opts
  const depth = depthType !== undefined
  const target = useMemo(() => {
    const t = new THREE.RenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType,
      depthBuffer: depth,
    })
    if (depthType !== undefined) t.depthTexture = new THREE.DepthTexture(1, 1, depthType)
    t.samples = samples
    return t
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useLayoutEffect(() => {
    target.setSize(w, h)
  }, [target, w, h])
  useEffect(() => () => target.dispose(), [target])
  return target
}

const tmpInvProjView = new THREE.Matrix4()
const tmpProjView = new THREE.Matrix4()
const tmpPanelInv = new THREE.Matrix4()
const tmpRot = new THREE.Matrix3()
const tmpPos = new THREE.Vector3()

/** Fills the ripple uniform slots newest-first and returns how many it used.
 *
 *  NEWEST first because the array is chronological: walking it forwards
 *  spends the budget on the oldest — the faintest, nearly-retired ripples —
 *  and silently drops the fresh ones a viewer is actually watching. That was
 *  harmless while every emitter capped its own array at MAX_RIPPLES; a
 *  satellite laying down a wake as it crosses does not, so the policy has to
 *  live here, where the budget is. */
function uploadRipples(
  slots: THREE.Vector4[],
  vels: THREE.Vector2[],
  srcs: number[],
  ripples: readonly GlassRipple[],
  q: GlassParams,
  now: number,
): number {
  if (q.rippleAmp <= 0) return 0
  let nr = 0
  for (let k = ripples.length - 1; k >= 0 && nr < MAX_RIPPLES; k--) {
    const rp = ripples[k]
    if (!rp) continue
    const age = now - rp.t0
    if (age < 0 || age > q.rippleLife) continue
    // The retirement window folds into the amplitude here — one multiply per
    // ripple per frame instead of per pixel, and it keeps the shader's loop
    // describing physics only.
    const fade = rippleRetirement(age, q.rippleLife)
    if (fade <= 0) continue
    vels[nr]?.set(rp.vx ?? 0, rp.vy ?? 0)
    srcs[nr] = Math.max(rp.src ?? q.rippleSource, 1e-4)
    slots[nr++]?.set(rp.x, rp.y, age, rp.amp * q.rippleAmp * fade)
  }
  return nr
}

/** Stamps any glow with `t0 < 0` against `now`, then fills the glow uniform
 *  slots. Stamping here covers spillover arrays as well as direct targets so
 *  unstamped entries never age past `glowLife` in silence. */
function uploadGlows(
  slots: THREE.Vector4[],
  glows: GlassGlow[],
  q: GlassParams,
  now: number,
): number {
  for (const gw of glows) if (gw.t0 < 0) gw.t0 = now
  if (q.glowAmp <= 0) return 0
  let ng = 0
  for (const gw of glows) {
    if (ng >= MAX_GLOWS) break
    const age = now - gw.t0
    if (age < 0 || age > q.glowLife) continue
    slots[ng++]?.set(gw.x, gw.y, age, gw.amp * q.glowAmp)
  }
  return ng
}

function uploadPanelShapes(
  u: ReturnType<typeof createGlassSdfValues>,
  blobs: readonly GlassBlob[],
  rects: readonly GlassRect[],
): void {
  const nb = Math.min(blobs.length, MAX_BLOBS)
  for (let i = 0; i < nb; i++) {
    const b = blobs[i]
    if (b) u.blobSlots[i]?.set(b.x, b.y, b.r)
  }
  u.blobCount.value = nb
  const nq = Math.min(rects.length, MAX_RECTS)
  for (let i = 0; i < nq; i++) {
    const r = rects[i]
    if (!r) continue
    u.rectSlots[i]?.set(r.x, r.y, r.hw, r.hh)
    // Clamp radius to smaller half-extent so sdRoundRect never inverts when animated.
    u.rectRadii[i] = Math.min(r.r, Math.min(r.hw, r.hh))
  }
  u.rectCount.value = nq
}

interface GlassSample {
  frame: { texture: THREE.Texture; paint: DomPaintReceipt }
  presenter: SurfaceManualPresenter
}

function drawnGlassFrame(frame: GlassSample['frame'] | null | undefined, ink: THREE.Texture, after: THREE.Texture, drawn: boolean) {
  return frame && ink === frame.texture && after === ink && drawn ? frame : null
}

interface GlassFrameOutput {
  read(texture: THREE.Texture): GlassSample['frame'] | null
  draw(mesh: THREE.Mesh, render: () => void, samples: readonly GlassSample[]): void
}

export function GlassSdfCompositor({
  lightDir = [4, 7, 5],
  frameOutput,
  restClock,
}: {
  lightDir?: [number, number, number]
  frameOutput?: GlassFrameOutput
  /** The clock the edge warp runs on, so it rests with the scene's other ambient motion. Omitted: wall time. */
  restClock?: RestClock
}) {
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const w = Math.max(1, Math.round(size.width * dpr))
  const h = Math.max(1, Math.round(size.height * dpr))

  const gl = useThree((s) => s.gl)
  const rootScene = useThree((s) => s.scene)
  // Fiber types the renderer as WebGLRenderer; SurfaceCanvas supplies a
  // WebGPURenderer, which is what takes a RenderTarget.
  if (!(gl instanceof WebGPURenderer)) throw new Error('The glass compositor needs the WebGPURenderer from SurfaceCanvas')
  const { panels: sdfPanels, ink: sdfInk } = storeForScene(rootScene)

  useEffect(() => {
    window.__glassInk = sdfInk
    return () => {
      if (window.__glassInk === sdfInk) delete window.__glassInk
    }
  }, [sdfInk])

  // MSAA on the scene pass only: the panels get exact analytic coverage from
  // the SDF, but the props and the wall behind them are still triangles.
  // The depth texture stays multisampled on WebGPU, where the glass pass
  // reads its first sample; the WebGL 2 fallback resolves it alongside the
  // colour (RenderTarget.resolveDepthBuffer defaults true). Either way
  // occlusion survives.
  //
  // The fallback resolves by blitting its multisampled depth renderbuffer,
  // which Three 0.186.1 always allocates as DEPTH_COMPONENT24 (its FloatType
  // test compares a Three constant with gl.FLOAT, so it never matches). A
  // blit needs matching formats, and a FloatType texture is DEPTH_COMPONENT32F:
  // every frame raised a GL error and the scene had no depth (measured
  // 2026-10-09). UnsignedIntType is DEPTH_COMPONENT24 there. WebGPU keeps
  // 32-bit float depth.
  const depthType = 'isWebGPUBackend' in gl.backend ? THREE.FloatType : THREE.UnsignedIntType
  const sceneFbo = useTarget(w, h, { samples: 4, depthType })
  const pingA = useTarget(w, h)
  const pingB = useTarget(w, h)

  // The ink slot's texture until a panel's DOM binds. Not one of the
  // targets: a pass may not sample the target it is drawing into.
  const noInk = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    t.needsUpdate = true
    return t
  }, [])
  const values = useMemo(
    () =>
      createGlassSdfValues(
        { blobs: MAX_BLOBS, rects: MAX_RECTS, ripples: MAX_RIPPLES, glows: MAX_GLOWS },
        { src: sceneFbo.texture, depth: sceneFbo.depthTexture!, ink: noInk },
      ),
    [sceneFbo, noInk],
  )
  const glass = useMemo(() => createGlassMaterial(values), [values])
  const blit = useMemo(() => createBlitMaterial(sceneFbo.texture), [sceneFbo])

  // Two one-mesh scenes (`frustumCulled = false`: vertex node writes clip space directly).
  const [glassScene, blitScene, blitMesh, quadGeo, quadCam] = useMemo(() => {
    const geo = new THREE.PlaneGeometry(2, 2)
    const mk = (m: THREE.Material) => {
      const s = new THREE.Scene()
      const mesh = new THREE.Mesh(geo, m)
      mesh.frustumCulled = false
      s.add(mesh)
      return { scene: s, mesh }
    }
    // The vertex node ignores the camera; WebGPU still updates its projection.
    const output = mk(blit.material)
    return [mk(glass).scene, output.scene, output.mesh, geo, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)]
  }, [glass, blit])

  // The wall's Surface draws into sceneFbo, and a draw into a target presents
  // only when the screen draw that carries its pixels closes it
  // (docs/compositor-output.md). The glass passes refract sceneFbo into the
  // composite the blit draws.
  const output = useSurfaceOutput([sceneFbo])
  useLayoutEffect(() => {
    blitMesh.onBeforeRender = output.onBeforeRender
    blitMesh.onAfterRender = output.onAfterRender
  }, [blitMesh, output])

  useEffect(
    () => () => {
      quadGeo.dispose()
      glass.dispose()
      blit.material.dispose()
    },
    [quadGeo, glass, blit],
  )
  useEffect(() => () => noInk.dispose(), [noInk])

  useFrame(({ scene, camera, clock, invalidate }) => {
    const panels = [...sdfPanels.values()].filter((p) => p.group.current)
    const now = clock.elapsedTime
    let liveWaves = 0

    // Hide the panel groups during the world pass so no child is refracted into its own panel.
    for (const p of panels) p.group.current!.visible = false
    gl.setRenderTarget(sceneFbo)
    gl.render(scene, camera)
    for (const p of panels) p.group.current!.visible = true

    if (panels.length === 0) {
      blit.src.value = sceneFbo.texture
      gl.setRenderTarget(null)
      gl.render(blitScene, quadCam)
      return
    }

    // Read the preceding pass in view-space depth order. Radial distance sorted
    // the off-axis rail behind the farther card and refracted its ink twice.
    for (const p of panels) {
      p.group.current!.getWorldPosition(tmpPos).applyMatrix4(camera.matrixWorldInverse)
      p.depth = tmpPos.z
    }
    panels.sort((a, b) => a.depth - b.depth)

    const u = values
    tmpProjView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    tmpInvProjView.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse)
    u.projView.value.copy(tmpProjView)
    u.invProjView.value.copy(tmpInvProjView)
    u.view.value.copy(camera.matrixWorldInverse)
    u.camPos.value.setFromMatrixPosition(camera.matrixWorld)
    // SAFETY: the depth reconstruction below is perspective math — it is
    // only reached from this composite pass, which the scene mounts under a
    // perspective camera. r3f types the store's camera as the base class,
    // which carries neither plane.
    const perspective = camera as THREE.PerspectiveCamera
    u.near.value = perspective.near
    u.far.value = perspective.far
    u.depth.value = sceneFbo.depthTexture!
    u.lightDir.value.set(lightDir[0], lightDir[1], lightDir[2])

    let src: THREE.RenderTarget = sceneFbo
    let dst = pingA
    const presentedPanels: SdfPanel[] = []
    const sampledFrames: GlassSample[] = []
    for (const p of panels) {
      const g = p.group.current!
      tmpPanelInv.copy(g.matrixWorld).invert()
      tmpRot.setFromMatrix4(g.matrixWorld)
      u.panelInv.value.copy(tmpPanelInv)
      u.panelRot.value.copy(tmpRot)
      u.half.value.copy(p.half)
      u.hasBase.value = p.hasBase ? 1 : 0
      u.inkRect.value.copy(p.inkRect)
      const ink = sdfInk.get(p.label) ?? null
      const frame = ink ? frameOutput?.read(ink) : null
      u.src.value = src.texture
      u.ink.value = ink ?? noInk
      u.hasInk.value = ink ? 1 : 0
      const q = p.params
      u.radius.value = q.radius
      u.bezel.value = q.bezel
      u.thickness.value = q.thickness
      u.spread.value = q.spread
      u.ior.value = q.ior
      u.chroma.value = q.chroma
      u.rough.value = q.roughness
      u.tint.value.set(q.tint)
      u.tintAmount.value = q.tintAmount
      u.edgeLight.value = q.edgeLight
      u.edgeReflect.value = q.edgeReflect
      u.edgeWarp.value = Math.max(q.edgeWarp, 0)
      u.edgeWarpSpeed.value = q.edgeWarpSpeed
      u.time.value = restClock ? restClock.time() : now
      u.specular.value = q.specular
      u.inkOpacity.value = q.inkOpacity
      u.smooth.value = Math.max(q.smooth, 1e-4)   // smin divides by k
      uploadPanelShapes(u, p.blobs, p.rects)

      // Ages, not timestamps: the material gets `now - t0`, so the wave loop
      // reads no clock, and a ripple that has outlived `rippleLife` simply never
      // reaches the uniform (the emitter prunes it too — this is the guard).
      u.rippleK.value = Math.max(q.rippleK, 1e-3)
      u.rippleNu.value = Math.max(q.rippleNu, 0)
      u.rippleDecay.value = Math.max(q.rippleDecay, 1e-3)
      u.rippleInk.value = q.rippleInk
      u.rippleWaveSpeed.value = Math.max(q.rippleWaveSpeed, 1e-3)
      u.rippleCount.value = uploadRipples(
        u.rippleSlots,
        u.rippleVelSlots,
        u.rippleSrcRadii,
        p.ripples,
        q,
        now,
      )

      u.glowColor.value.set(q.glowColor)
      u.glowReach.value = Math.max(q.glowReach, 1e-3)
      u.glowLife.value = Math.max(q.glowLife, 1e-3)
      u.glowCount.value = uploadGlows(u.glowSlots, p.glows, q, now)
      liveWaves += u.rippleCount.value + u.glowCount.value

      const boundInk = u.ink.value
      const triangles = gl.info.render.triangles
      gl.setRenderTarget(dst)
      gl.render(glassScene, quadCam)
      const sampled = drawnGlassFrame(frame, boundInk, u.ink.value, gl.info.render.triangles > triangles)
      if (sampled) sampledFrames.push({ frame: sampled, presenter: p.presenter })
      if (ink && !frameOutput) presentedPanels.push(p)
      src = dst
      dst = dst === pingA ? pingB : pingA
    }

    // Out of linear light, once.
    blit.src.value = src.texture
    gl.setRenderTarget(null)
    const drawFinal = () => gl.render(blitScene, quadCam)
    if (frameOutput) frameOutput.draw(blitMesh, drawFinal, sampledFrames)
    else drawFinal()
    for (const p of presentedPanels) {
      p.presenter.prove()
      p.presenter.present()
    }
    // Ripples and glows age in wall time and can outlive any input window.
    if (liveWaves > 0) invalidate()
  }, 1)

  return null
}
