// Surface prewarm build — makes the pipelines of `/gpu` Surfaces that have not
// lifted yet.
//
// The law: each card is made by the code that makes a mounting Surface's, then
// dropped. Its pipelines stay in the renderer's cache under the keys that
// Surface will ask for, so nothing here names a pipeline. A pipeline that fails
// leaves the cache, and the Surface builds it again at its lift. Builds run one
// at a time, each when the page is idle, so an engine that stops the page for
// a compile stops it for one at a time. What any lift needs comes first, and
// the four-sample versions of a turned card come last.
//
// Whether a card needs its pad draw depends on the CSS shadow and outline of
// content that may not be mounted, so every card with a material gets it.
//
// Ownership: `SurfacePrewarm.tsx` starts and stops it; `solidFrames.ts` builds
// the four-sample versions.

import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import { panelOf } from './gpuGeometry'
import { createManifestDriver, usesUnlitSurfaceShader, type MaterialManifest } from './manifest'
import { whenIdle } from './solidFrames'
import { loadEdgeLightDraw } from './surfaceEdgeLight'
import { selectSurfaceMaterial, type SurfaceMaterialSlot } from './surfaceMaterialSlot'
import { finishModule, shadowModule } from './surfaceModuleLoaders'
import { createPlaneGeometry } from './surfacePlane'
import type { AnyMaterialManifest, PrewarmedSurface } from './SurfacePrewarm'
import { loadPadDraw, loadShadowApart } from './surfaceSlots'
import type { GpuMaterial, GpuMaterialFactory, GpuRenderer } from './webgpu'

interface PrewarmRequest {
  readonly renderer: GpuRenderer
  readonly lighting: SurfaceLighting
  readonly surfaces: readonly PrewarmedSurface[]
  /** Aborted, it starts no other build. The one that runs finishes, and its pipelines stay. */
  readonly signal: AbortSignal
}

type MaterialOwner = Parameters<typeof selectSurfaceMaterial>[0]['owner']

interface StandIn {
  /** Whether nothing it asked for is still building. It asks for what is missing. */
  settled(): boolean
  dispose(): void
}

/** Makes a draw, waits until it has settled, and drops it. `make` gets the function to run whenever one of its builds ends. */
async function buildDraw(make: (wake: () => void) => StandIn): Promise<void> {
  let wake = () => {}
  const draw = make(() => wake())
  try {
    await new Promise<void>((resolve) => {
      wake = () => { if (draw.settled()) resolve() }
      wake()
    })
  } finally {
    draw.dispose()
  }
}

function factoryOf({ materialFactory, material }: PrewarmedSurface): GpuMaterialFactory | undefined {
  if (materialFactory || !material) return materialFactory
  return createManifestDriver(asManifest(material)).factory
}

function asManifest(material: AnyMaterialManifest): MaterialManifest<unknown> {
  // SAFETY: `pack` runs only on `initial` here, and one manifest declares both for the same values.
  return material as MaterialManifest<unknown>
}

async function selectMaterial({ renderer, lighting }: PrewarmRequest, surface: PrewarmedSurface): Promise<SurfaceMaterialSlot | null> {
  const { finish } = surface
  const finishMod = finish ? await finishModule.settled() : null
  if (finish && !finishMod) return null
  const owner: MaterialOwner = { materialSlot: null, uploadedMaterial: null }
  selectSurfaceMaterial({
    owner, renderer, finish, finishMod, hasPanel: panelOf(lighting) !== undefined, factory: factoryOf(surface), uniforms: undefined, invalidate() {},
  })
  return owner.materialSlot
}

async function buildPad(renderer: GpuRenderer, material: GpuMaterial): Promise<void> {
  const mod = usesUnlitSurfaceShader(material) ? null : await loadPadDraw.settled()
  if (!mod) return
  await buildDraw((wake) => {
    const pad = mod.createSurfacePad(renderer, wake)
    return { settled: () => pad.drawsUnder(material) !== undefined, dispose: pad.dispose }
  })
}

async function buildShadow(renderer: GpuRenderer, material: GpuMaterial, { shadow, motion }: PrewarmedSurface): Promise<void> {
  const mod = shadow ? await shadowModule.settled() : null
  if (!shadow || !mod) return
  await buildDraw((wake) => {
    const handle = mod.createGpuSurfaceShadow(renderer, shadow, wake)
    const plane = createPlaneGeometry(renderer.device, 1, 1)
    plane.deformed = motion === 'bends'
    return {
      settled: () => handle.prewarmDeformed(material, plane) && handle.isReady(),
      dispose() {
        handle.dispose()
        plane.dispose()
      },
    }
  })
  const fades = shadow !== true && shadow.fadeCssShadow === true
  if (fades) await (await loadShadowApart.settled())?.prewarmShadowApart(renderer)
}

async function buildEdgeLight({ renderer, lighting }: PrewarmRequest, material: GpuMaterial, { edgeLight }: PrewarmedSurface): Promise<void> {
  const mod = edgeLight && lighting !== 'none' ? await loadEdgeLightDraw.settled() : null
  if (!mod) return
  await buildDraw((wake) => {
    const light = mod.createSurfaceEdgeLight(renderer, wake, () => {})
    return { settled: () => light.prewarm(material), dispose: light.dispose }
  })
}

/** Builds what `surface` draws with at one sample per pixel, and returns what its turned frames would add. */
async function buildSurface(request: PrewarmRequest, surface: PrewarmedSurface) {
  const { renderer, signal } = request
  const slot = await selectMaterial(request, surface)
  if (!slot) return { turns: false, readsBackdrop: false }
  try {
    const { material } = slot
    await material.ready
    for (const build of [
      () => buildPad(renderer, material),
      () => buildShadow(renderer, material, surface),
      () => buildEdgeLight(request, material, surface),
    ]) {
      if (!signal.aborted) await build()
    }
    return { turns: surface.motion !== 'none' || material.deformsVertices === true, readsBackdrop: material.needsBackdrop === true }
  } finally {
    slot.release()
  }
}

const idle = () => new Promise<void>(whenIdle)

/** Builds the pipelines of `surfaces`. Settles when each is built or has failed, or once `signal` is aborted. */
export async function prewarmSurfaces(request: PrewarmRequest): Promise<void> {
  const { renderer, surfaces, signal } = request
  let turns = false
  let readsBackdrop = false
  for (const surface of surfaces) {
    await idle()
    if (signal.aborted) return
    try {
      const built = await buildSurface(request, surface)
      turns ||= built.turns
      readsBackdrop ||= built.readsBackdrop
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') console.error('[munari/gpu] a Surface could not be built ahead, so it builds at its first lift.', error)
    }
  }
  if (turns && !signal.aborted) await renderer.prepareSolidFrames(readsBackdrop)
}
