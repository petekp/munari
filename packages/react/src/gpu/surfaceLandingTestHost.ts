import { createElement, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { CrossingPhase } from '@munari/core'
import { syncScrollViewport, tickSurfaces } from './gpuEngine'
import { getOrCreateGpuHost, hostInternals, type GpuHost, type RegisteredSurface, type SurfaceFrame } from './host'
import { asGpu } from './gpuTestDoubles'
import type { GpuDrawItem, GpuMaterial, GpuMaterialFactory } from './webgpu'
import { Surface } from './Surface'
import { makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { recordPageHolds } from './surfaceLanding'
import { SurfaceRevealContext, type RevealScope } from './surfaceRevealContext'
import { admitDraws, type DrawBindings } from './webgpuDraws'

export const roots: Root[] = []

export function sizeViewport(host: GpuHost, page = new DOMRect(0, 0, 800, 600), overscan = 0) {
  const hostEl = document.createElement('div')
  hostEl.getBoundingClientRect = () => page
  syncScrollViewport({
    hostEl, canvasEl: document.createElement('canvas'), host, renderer: null, overscan, fov: 42,
    scroll: { appliedWindow: null, missed: false, shows: { place: false, camera: false, partial: false } }, applyStyle: false,
  })
}

export function submit(
  host: GpuHost, surfaces: readonly [RegisteredSurface, DOMRect][], elapsedMs: number, dtMs = 16, binds: (item: GpuDrawItem) => boolean = () => true,
  pageHolds: readonly DOMRect[] = [], stepped = false,
) {
  const frame: SurfaceFrame = { dtMs, elapsedMs, nowMs: elapsedMs, stepped, viewport: host.viewport, items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false }
  tickSurfaces(frame, surfaces.map(([surface]) => surface), surfaces.map(([, rect]) => rect))
  recordPageHolds(frame.items, pageHolds.map((rect) => ({ rect, section: undefined })), host.viewport)
  const bindings = asGpu<DrawBindings>({})
  const { withheld } = admitDraws(frame.items, false, (item) => (binds(item) ? bindings : null), elapsedMs)
  const encoded = frame.items.filter((item) => !withheld.has(item) && binds(item))
  for (const item of encoded) item.onPassComplete?.({ colorWritten: item.colorWrite, triangles: 2 })
  return encoded.filter((item) => item.colorWrite).map((item) => item.size[0] === 200 && item.renderOrder)
}

export function unreadyMaterial(ready: Promise<void>) {
  return asGpu<GpuMaterial>({
    ready,
    isReady: () => false,
    isPending: () => false,
    usesDynamicFrameOffset: true,
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose() {},
  })
}

interface Shown { readonly phase: CrossingPhase; readonly progress: number }
type FrameContext = Parameters<NonNullable<ComponentProps<typeof Surface>['onFrame']>>[0]

export function landingHarness(commit: (render: () => void) => void) {
  function mountHost(
    canvasId: string, textureReady: (made: number) => () => boolean, upperMaterial?: GpuMaterialFactory, upperFrame?: (frame: FrameContext) => void,
    scope: RevealScope | null = null,
  ) {
    const host = getOrCreateGpuHost(canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('The host has no internals')
    host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
    sizeViewport(host)
    const base = makeCrossingTestEngine()
    let made = 0
    internal.setEngine({
      ...base,
      createGpuSurfaceTexture: (...args: Parameters<typeof base.createGpuSurfaceTexture>) => {
        const texture = base.createGpuSurfaceTexture(...args)
        return { ...texture, uploaded: textureReady(made++) }
      },
    })
    const shown = new Map<string, Shown[]>([['lower', []], ['upper', []]])
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const surface = (name: 'lower' | 'upper', renderOrder: number, inScene: boolean, drawInScene: boolean) =>
      createElement(Surface, {
        key: name, canvasId, inScene, drawInScene, size: [200, 120], renderOrder, materialFactory: name === 'upper' ? upperMaterial : undefined,
        onFrame: (frame) => {
          shown.get(name)?.push({ phase: frame.phase, progress: frame.progress })
          if (name === 'upper') upperFrame?.(frame)
        },
      }, createElement('div', null, name))
    const show = (names: readonly ('lower' | 'upper')[], outOfScene: readonly ('lower' | 'upper')[] = [], undrawn: readonly ('lower' | 'upper')[] = []) => {
      const surfaces = names.map((name) => surface(name, name === 'lower' ? 0 : 1, !outOfScene.includes(name), !undrawn.includes(name)))
      commit(() => root.render(createElement(SurfaceRevealContext, { value: scope }, ...surfaces)))
      return [...internal.surfaces.values()]
    }
    return { host, internal, show, shown }
  }

  function mountPair(canvasId: string, upperReady: () => boolean) {
    const mounted = mountHost(canvasId, (made) => (made === 0 ? () => true : upperReady))
    const [lower, upper] = mounted.show(['lower', 'upper'])
    if (!lower || !upper) throw new Error('Both Surfaces must register')
    return { ...mounted, lower, upper }
  }

  async function mountUnreadyPair(canvasId: string, ready: Promise<void>) {
    const material = unreadyMaterial(ready)
    const mounted = mountHost(canvasId, () => () => true, { create: () => material })
    const [lower, upper] = mounted.show(['lower', 'upper'])
    if (!lower || !upper) throw new Error('Both Surfaces must register')
    await new Promise((resolve) => setTimeout(resolve, 0))
    const pair: [RegisteredSurface, DOMRect][] = [[lower, new DOMRect(100, 100, 200, 120)], [upper, new DOMRect(200, 160, 200, 120)]]
    return { ...mounted, lower, upper, pair }
  }

  return { mountHost, mountPair, mountUnreadyPair }
}
