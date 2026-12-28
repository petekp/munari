// WebGPU Surface views — the HTML publishes its runtime after React commits it.
// A View can come before its HTML, or disappear independently of the page hold.

import { createContext, use, useCallback, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react'
import { lazyModule } from '@munari/core'
import { useLazyModule } from '../lib/useLazyModule'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import type { SurfaceViewProps } from '../primitives/surface/surfaceViewProps'
import type { GpuHost } from './host'
import { useCaptureSupport } from '../primitives/surface/surfaceSupport'
import type { SurfaceProps } from './surfaceDom'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'

export type { SurfaceViewProps } from '../primitives/surface/surfaceViewProps'

export interface SurfaceRootProps {
  readonly children: ReactNode
  readonly canvasId?: string
  readonly inScene?: boolean
}

export type SurfaceHTMLProps<T = Record<string, never>> = Omit<SurfaceProps<T>,
  'canvasId' | 'inScene' | 'pointerRoute' | 'exclusive'>

type Runtime = SurfaceRuntime<unknown>
interface ViewRuntime {
  readonly crossing: Runtime['crossing']
  readonly recordSampledDraw: Runtime['recordSampledDraw']
  readonly inputs: Pick<Runtime['inputs'], 'host' | 'captureRoot'>
  readonly props: Pick<Runtime['props'], 'liveRoot' | 'pointerEvents' | 'renderOrder' | 'drawInScene'>
  readonly gpu: Pick<Runtime['gpu'], 'tex'>
  readonly source: Runtime['source']
  readonly mounted: boolean
  readonly inScene: boolean
  presentation(): ReturnType<Runtime['presentation']>
}

export interface ViewSource {
  readonly host: GpuHost
  readonly runtime: ViewRuntime
  readonly captureRoot: HTMLDivElement
  readonly root: HTMLDivElement
}

interface ViewRoot {
  readonly canvasId?: string
  readonly inScene?: boolean
  readonly source: ViewSource | null
  readonly attach: (next: ViewSource) => () => void
  readonly nearby: boolean
  readonly changeNearby: (delta: 1 | -1) => void
}

const Context = /* @__PURE__ */ createContext<ViewRoot | null>(null)
const viewCode = /* @__PURE__ */ lazyModule(() => import('./gpuView'), 'the view code could not load, so the original Surface stays available.')

export function SurfaceRoot({ children, canvasId, inScene }: SurfaceRootProps) {
  const [source, setSource] = useState<ViewSource | null>(null)
  const [nearby, setNearby] = useState(0)
  const changeNearby = useCallback((delta: 1 | -1) => setNearby(n => n + delta), [])
  const attach = useCallback((next: ViewSource) => {
    setSource(current => {
      if (current && current !== next) throw new Error('A Surface.Root can contain only one Surface.HTML.')
      return next
    })
    return () => setSource(current => current === next ? null : current)
  }, [])
  const root = useMemo(() => ({ source, attach, canvasId, inScene, nearby: nearby > 0, changeNearby }),
    [source, attach, canvasId, inScene, nearby, changeNearby])
  return <Context value={root}>{children}</Context>
}

export function useViewRoot(): ViewRoot {
  const root = use(Context)
  if (!root) throw new Error('Surface.HTML and Surface.View need a Surface.Root.')
  return root
}

export function SurfaceView(props: SurfaceViewProps) {
  const { source, inScene, changeNearby } = useViewRoot()
  const { id, className, style, hidden, ref, from, through, fit, pointerEvents, renderOrder } = props
  const destination = useRef<HTMLDivElement>(null)
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(ref, () => destination.current, [])
  const supported = useCaptureSupport()
  const needed = Boolean(source && supported && globalThis.navigator?.gpu && inScene !== false && !hidden)
  const code = useLazyModule(viewCode, needed)
  const view = useRef<import('./gpuView').GpuView | null>(null)
  useIsoLayoutEffect(() => {
    const box = destination.current
    if (!box || !source || !code || code === 'unavailable') return
    const current = code.mountView(source, box, changeNearby)
    view.current = current
    return () => {
      view.current = null
      current.dispose()
    }
  }, [source, code, changeNearby])

  useIsoLayoutEffect(() => {
    view.current?.update({ from, through, fit, pointerEvents, renderOrder })
  }, [source, code, from, through, fit, pointerEvents, renderOrder])

  return <div ref={destination} aria-hidden="true" className={className} id={id} hidden={hidden}
    style={{ aspectRatio: 'var(--munari-view-ratio)', ...style, pointerEvents: 'none' }} />
}
