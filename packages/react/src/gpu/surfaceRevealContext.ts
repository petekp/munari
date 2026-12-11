// A reveal member contributes its initial draw items to its section's decision on this frame.
import { createContext, use, useMemo } from 'react'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import type { GpuHost } from './host'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { FrameDrawItems } from './webgpuDraws'
import type { SurfaceStatus } from '../primitives/surface/surfaceStatus'

export interface RevealSection {
  admit(items: readonly GpuDrawItem[], prepare: (item: GpuDrawItem) => boolean, withheld: Set<GpuDrawItem>): boolean
  open(): void
}

export interface RevealMember {
  attach(slot: HTMLElement | null): () => void
  status(status: SurfaceStatus): void
  /** Records this member's draws; true while its section still decides whether they encode. */
  collect(items: FrameDrawItems, start: number, card: GpuDrawItem): boolean
  /** Whether its section still decides whether its draws encode. */
  decides(): boolean
}

/** The content a Surface mounts in: its members stay attached for the content's lifetime, so a replaced content can be withheld. */
export interface RevealScope {
  member(host: GpuHost): RevealMember | undefined
  /** Whether the content still waits for its first reveal; a content nested in a waiting one joins its reveal. */
  waiting(): boolean
}

export const SurfaceRevealContext = createContext<RevealScope | null>(null)

/** A Surface that draws nothing in the scene joins no section: it has no draw of its own to reveal. */
export function useRevealMember(host: GpuHost, slot: HTMLElement | null, onStatus?: (status: SurfaceStatus) => void, draws = true) {
  const section = use(SurfaceRevealContext)
  const member = useMemo(() => (draws ? section?.member(host) : undefined), [section, host, draws])
  useIsoLayoutEffect(() => member?.attach(slot), [member, slot])
  const notify = member ? (status: SurfaceStatus) => {
    member.status(status)
    onStatus?.(status)
  } : onStatus
  return [member, notify] as const
}
