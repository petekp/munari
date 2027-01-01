// Paint chrome panel — wraps a major Windows 95 chrome deck inside a flat
// WebGPU `<Surface>` on `canvasId="paint-chrome"`, measuring `[data-mp-depth]`
// children into a live 1:1 RGBA normal/height/AO texture so static CSS bevels
// hand over cleanly to real point-lit 3D geometry.
//
// The law: `contentRef` lives inside `<Surface>` so `getBoundingClientRect()`
// stays invariant whether presented on the page or parked inside HTML-in-canvas.
// Heightfield rebuilds are rAF-throttled across resize, scroll, and attribute
// mutations (`aria-pressed`, `disabled`, `data-mp-depth`, `data-mp-pressing`),
// deliberately excluding `characterData` so status-bar readouts stay zero-cost.
// Press depression uses `followPress` so lost releases never stick a button.
//
// Ownership: `Paint.tsx` owns the outer `<SurfaceCanvas id="paint-chrome">`
// and shared `SurfaceLight`; this module owns per-panel GPU heightfield sync.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  Surface,
  createDynamicManifestDriver,
  createGpuDataTexture,
  followPress,
  requestGpuFrame,
  type FollowedPress,
  type SurfaceFrameContext,
} from '@petepetrash/munari/gpu'
import {
  paintChromeBevelManifest,
  type PaintChromeBevelUniforms,
} from './paintChromeBevel.material.gen'
import {
  measureChromeControlBoxes,
  rasterizeChromeHeightfield,
} from './paintChromeHeightfield'

export const PAINT_CHROME_CANVAS_ID = 'paint-chrome'

export type ChromePanelStyle = 'panel' | 'titlebar' | 'enamel'

export type ChromePresetId = 'a' | 'b' | 'c'

const CHROME_PRESET_FACTORS = {
  a: { attenMix: 0.20, bevelContrast: 0.85, glossScale: 0.50, shadowScale: 0.54 },
  b: { attenMix: 0.42, bevelContrast: 1.45, glossScale: 1.00, shadowScale: 1.00 },
  c: { attenMix: 0.60, bevelContrast: 1.85, glossScale: 1.33, shadowScale: 1.35 },
} as const satisfies Record<ChromePresetId, { readonly attenMix: number; readonly bevelContrast: number; readonly glossScale: number; readonly shadowScale: number }>

function readChromePresetFromUrl(): ChromePresetId {
  if (!('location' in globalThis)) return 'b'
  const raw = new URLSearchParams(globalThis.location.search).get('chromePreset')
  if (raw === 'a' || raw === 'b' || raw === 'c') return raw
  return 'b'
}

const CHROME_STYLE_UNIFORMS = {
  panel: {
    surfaceParams: [0.42, 0.36, 1.0, 5.5],
    shadingParams: [0.46, 0.85, 0.016, 0.14],
    lightParams: [0.42, 1.45, 0, 0],
  },
  titlebar: {
    surfaceParams: [0.24, 0.72, 0.95, 4.5],
    shadingParams: [0.42, 0.75, 0.005, 0.18],
    lightParams: [0.42, 1.45, 0, 0],
  },
  enamel: {
    surfaceParams: [0.28, 0.58, 1.05, 6.5],
    shadingParams: [0.52, 0.88, 0.01, 0.16],
    lightParams: [0.42, 1.45, 0, 0],
  },
} as const satisfies Record<ChromePanelStyle, PaintChromeBevelUniforms>

function buildPresetUniforms(panelStyle: ChromePanelStyle, preset: ChromePresetId): PaintChromeBevelUniforms {
  const base = CHROME_STYLE_UNIFORMS[panelStyle]
  const f = CHROME_PRESET_FACTORS[preset]
  return {
    surfaceParams: [
      base.surfaceParams[0],
      Math.min(1.0, base.surfaceParams[1] * f.glossScale),
      base.surfaceParams[2],
      base.surfaceParams[3],
    ],
    shadingParams: [
      Math.min(0.85, base.shadingParams[0] * f.shadowScale),
      base.shadingParams[1],
      base.shadingParams[2],
      base.shadingParams[3],
    ],
    lightParams: [f.attenMix, f.bevelContrast, 0, 0],
  }
}

const PREWARM_DRIVER = createDynamicManifestDriver(paintChromeBevelManifest, [
  { textureBinding: 2, samplerBinding: 1, filter: 'linear', getView: () => null },
])

export const CHROME_PREWARM_SURFACES = [
  { materialFactory: PREWARM_DRIVER.factory },
] as const

const PRESSABLE_SELECTOR =
  '[data-mp-depth="raised"], [data-mp-depth="floating"], [data-mp-depth="swatch"]'

function isDisabledControl(el: HTMLElement): boolean {
  return el instanceof HTMLButtonElement && el.disabled
}

export interface PaintChromePanelProps {
  readonly panelStyle: ChromePanelStyle
  readonly canvasId?: string
  readonly uniformsOverride?: PaintChromeBevelUniforms
  readonly className?: string
  readonly outerBevel?: boolean
  readonly children: ReactNode
}

export function PaintChromePanel({
  panelStyle,
  canvasId = PAINT_CHROME_CANVAS_ID,
  uniformsOverride,
  className,
  outerBevel = true,
  children,
}: PaintChromePanelProps) {
  const slotRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const activePressRef = useRef<FollowedPress | null>(null)
  const [inSceneLit, setInSceneLit] = useState(false)
  const [panelSize, setPanelSize] = useState<readonly [number, number] | undefined>(undefined)

  useLayoutEffect(() => {
    const slot = slotRef.current
    if (!slot) return
    const updateSize = () => {
      const rect = slot.getBoundingClientRect()
      const w = Math.round(rect.width)
      const h = Math.round(rect.height)
      if (w <= 0 || h <= 0) return
      setPanelSize((prev) => (prev && prev[0] === w && prev[1] === h ? prev : [w, h]))
    }
    updateSize()
    const ro = new ResizeObserver(updateSize)
    ro.observe(slot)
    return () => ro.disconnect()
  }, [])

  const resources = useMemo(() => {
    const tex = createGpuDataTexture('rgba8unorm')
    const driver = createDynamicManifestDriver(paintChromeBevelManifest, [
      { textureBinding: 2, samplerBinding: 1, filter: 'linear', getView: tex.getView },
    ])
    return { tex, driver }
  }, [])

  useEffect(() => {
    return () => {
      activePressRef.current?.cancel()
      activePressRef.current = null
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      resources.tex.dispose()
    }
  }, [resources])

  const rebuildHeightfield = useCallback(() => {
    const root = contentRef.current
    if (!root || !panelSize) return
    const boxes = measureChromeControlBoxes(root)
    const hf = rasterizeChromeHeightfield(panelSize[0], panelSize[1], boxes, outerBevel)
    resources.tex.update(hf.width, hf.height, hf.bytes)
    requestGpuFrame(canvasId)
  }, [canvasId, outerBevel, panelSize, resources])

  const scheduleRebuild = useCallback(() => {
    if (rafRef.current !== null) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      rebuildHeightfield()
    })
  }, [rebuildHeightfield])

  useLayoutEffect(() => {
    rebuildHeightfield()
  }, [rebuildHeightfield])

  useEffect(() => {
    const root = contentRef.current
    if (!root) return

    const ro = new ResizeObserver(scheduleRebuild)
    ro.observe(root)

    const mo = new MutationObserver(scheduleRebuild)
    mo.observe(root, {
      attributes: true,
      attributeFilter: ['aria-pressed', 'disabled', 'data-mp-depth', 'data-mp-val', 'class'],
      childList: true,
      subtree: true,
    })

    const onScroll = () => scheduleRebuild()
    root.addEventListener('scroll', onScroll, { capture: true, passive: true })

    return () => {
      ro.disconnect()
      mo.disconnect()
      root.removeEventListener('scroll', onScroll, { capture: true })
    }
  }, [scheduleRebuild, panelSize])

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const control = target.closest(PRESSABLE_SELECTOR)
      if (!(control instanceof HTMLElement) || isDisabledControl(control)) return

      activePressRef.current?.cancel()
      control.dataset.mpPressing = 'true'
      rebuildHeightfield()

      const press = followPress(event.nativeEvent, {
        end: () => {
          delete control.dataset.mpPressing
          activePressRef.current = null
          rebuildHeightfield()
        },
      })
      activePressRef.current = press
    },
    [rebuildHeightfield],
  )

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext) => {
      const resolved = uniformsOverride ?? buildPresetUniforms(panelStyle, readChromePresetFromUrl())
      resources.driver.writeUniforms(ctx.material, resolved)
      return false
    },
    [resources, panelStyle, uniformsOverride],
  )

  return (
    <div ref={slotRef} className={className}>
      {panelSize && (
        <Surface
          canvasId={canvasId}
          inScene
          pixelSnap
          pointerRoute="auto"
          refresh="auto"
          size={panelSize}
          materialFactory={resources.driver.factory}
          onFrame={onFrame}
          onPresentationChange={(p) => setInSceneLit(p === 'scene')}
        >
          <div
            ref={contentRef}
            className="mp-chrome-surface-root"
            style={{ width: `${panelSize[0]}px`, height: `${panelSize[1]}px` }}
            data-chrome-lit={inSceneLit ? 'true' : undefined}
            onPointerDown={handlePointerDown}
          >
            {children}
          </div>
        </Surface>
      )}
    </div>
  )
}
