// WebGPU light-bounce pane wrapper — renders one reflective Surface backed by
// the shared emitter capture driver (`@petepetrash/munari/gpu`).

import { useCallback, type ReactNode } from 'react'
import { Surface, type GpuMaterialFactory, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import type { FrontierBounceUniforms } from './frontierBounce.material.gen'
import { buildBounceUniforms, type MutableBounceTuning } from './frontierBounceTuning'

export interface BouncePaneSurfaceProps {
  readonly canvasId: string
  readonly inScene: boolean
  readonly size: readonly [number, number]
  readonly cornerRadius: number
  readonly materialFactory: GpuMaterialFactory
  readonly stageElRef: { readonly current: HTMLDivElement | null }
  readonly slotElRef: { readonly current: HTMLDivElement | null }
  readonly emitterElRef: { readonly current: HTMLDivElement | null }
  readonly emitterReady: () => boolean
  readonly tuningRef: { readonly current: MutableBounceTuning }
  readonly children: ReactNode
}

export function BouncePaneSurface({
  canvasId,
  inScene,
  size,
  cornerRadius,
  materialFactory,
  stageElRef,
  slotElRef,
  emitterElRef,
  emitterReady,
  tuningRef,
  children,
}: BouncePaneSurfaceProps) {
  const handleFrame = useCallback(
    (ctx: SurfaceFrameContext<FrontierBounceUniforms>) => {
      const stage = stageElRef.current
      const slot = slotElRef.current
      if (!stage || !slot) return false
      const stageRect = stage.getBoundingClientRect()
      const slotRect = slot.getBoundingClientRect()
      if (stageRect.width <= 0 || slotRect.width <= 0) return false

      const panelRectCss: readonly [number, number, number, number] = [
        slotRect.left - stageRect.left,
        slotRect.top - stageRect.top,
        Math.max(1, slotRect.width),
        Math.max(1, slotRect.height),
      ]

      const emitRect = emitterElRef.current?.getBoundingClientRect()
      const emitterRectCss: readonly [number, number, number, number] =
        emitRect && emitRect.width > 0 && emitRect.height > 0
          ? [
              emitRect.left - stageRect.left,
              emitRect.top - stageRect.top,
              Math.max(8, emitRect.width),
              Math.max(8, emitRect.height),
            ]
          : [290, 110, 512, 356]

      ctx.setUniforms(
        buildBounceUniforms({
          tuning: tuningRef.current,
          panelRectCss,
          emitterRectCss,
          emitterReady: emitterReady(),
          cornerRadius,
        }),
      )
      return false
    },
    [stageElRef, slotElRef, emitterElRef, emitterReady, tuningRef, cornerRadius],
  )

  return (
    <Surface<FrontierBounceUniforms>
      canvasId={canvasId}
      inScene={inScene}
      size={size}
      materialFactory={materialFactory}
      onFrame={handleFrame}
    >
      {children}
    </Surface>
  )
}
