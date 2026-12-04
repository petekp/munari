// A reveal member contributes its initial draw items to its section's decision on this frame.
import { createContext, use, useMemo } from 'react'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import type { GpuHost } from './host'
import type { GpuDrawItem } from './gpuGeometry'
import type { SurfaceStatus } from './surfaceStatus'

export interface RevealSection {
  admit(items: readonly GpuDrawItem[], prepare: (item: GpuDrawItem) => boolean, withheld: Set<GpuDrawItem>): boolean
  open(): void
}

export interface RevealMember {
  attach(slot: HTMLElement | null): () => void
  status(status: SurfaceStatus): void
  collect(items: SectionDrawItems, start: number, card: GpuDrawItem): void
}

export type SectionDrawItems = GpuDrawItem[] & { sections?: Set<RevealSection> }
export const SurfaceRevealContext = createContext<((host: GpuHost) => RevealMember | undefined) | null>(null)

export function useRevealMember(host: GpuHost, slot: HTMLElement | null, onStatus?: (status: SurfaceStatus) => void) {
  const section = use(SurfaceRevealContext)
  const member = useMemo(() => section?.(host), [section, host])
  useIsoLayoutEffect(() => member?.attach(slot), [member, slot])
  const notify = member ? (status: SurfaceStatus) => {
    member.status(status)
    onStatus?.(status)
  } : onStatus
  return [member, notify] as const
}
