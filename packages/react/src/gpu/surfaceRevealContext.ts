// A reveal member contributes its initial draw items to its section's decision on this frame.
import { createContext, use, useMemo } from 'react'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import type { GpuHost } from './host'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { FrameDrawItems } from './webgpuDraws'
import type { SurfaceStatus } from '../primitives/surface/surfaceStatus'

/**
 * What a submission may do with a section that still decides its members' draws:
 * `ready` opens it if the landing law lands every member, `released` opens it as it
 * stands, and `waiting` and `retired` withhold it (decisions.md #108, #111).
 */
export type RevealAdmission = 'waiting' | 'ready' | 'released' | 'retired'

export interface RevealSection {
  /** Null once the section is open and no longer decides. */
  admission(items: readonly GpuDrawItem[], prepare: (item: GpuDrawItem) => boolean): RevealAdmission | null
  /** Whether its admission waits for this card: a required member's, inside the window. */
  requires(items: readonly GpuDrawItem[], card: GpuDrawItem): boolean
  /** Withholds what a section that does not open on this submission must not draw. */
  withhold(items: readonly GpuDrawItem[], withheld: Set<GpuDrawItem>): void
  /** Opens the section with this submission, which withholds the content it replaces. */
  admit(items: readonly GpuDrawItem[], withheld: Set<GpuDrawItem>): void
  open(): void
}

export interface RevealMember {
  attach(slot: HTMLElement | null): () => void
  status(status: SurfaceStatus): void
  /** Records this member's draws, and returns its section while that section still decides whether they encode. */
  collect(items: FrameDrawItems, start: number, card: GpuDrawItem): RevealSection | undefined
  /** Its section while that section still decides whether its draws encode. */
  deciding(): RevealSection | undefined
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
