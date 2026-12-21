// Copy draw wait — whether the scene draws a copy older than its element, for
// an ElementSurface's copy and an element capture's (decisions.md #123).
//
// The law: the copy is behind while the follow reports a restarted build. A
// copy that lands during a restart, or while an earlier copy's paint is
// undrawn, waits until the scene draws a paint read from that copy. A landing
// never ends a wait and never changes whether the copy is behind: only the
// follow's report and a drawn paint do, and each binding publishes its status
// at both. The wait outlasts `waitCounts` turning false, so a Surface that
// leaves the scene and comes back still says its copy is undrawn.
//
// The fault (2026-12-21, gate:stress-page on CI's SwiftShader runner, runs
// 50751913811 and 50759690641): each binding started the wait only for a copy
// that landed during a restarted build. A copy that landed while an earlier
// copy's paint was undrawn ended that wait as it landed, and the ElementSurface
// published nothing: in 10 of 126 element-surface runs, 1 to 6 of 8
// ElementSurfaces reported copyBehind for 20 s after their last paint had
// uploaded. An element capture's status cleared when the earlier copy's paint
// was shown instead.
//
// Ownership: elementCopyFollow.ts reports restarts; each binding says when a
// wait counts and publishes the status.

export interface CopyDrawWait {
  /** Whether the copy on show is older than its element. */
  readonly behind: boolean
  /** The follow's report: a build restarted (true), or the copy it built is on show (false). */
  follow(restarted: boolean): void
  /** A copy landed; `firstRead` is the first DOM read that paints it. */
  land(firstRead: number): void
  /** The scene drew a paint of DOM read `read`. Returns whether that ended the wait. */
  drawn(read: number): boolean
  /** The copy failed to build or left its source: nothing is waited on. */
  clear(): void
}

/** `waitCounts` says whether a wait for a paint counts as behind now: an ElementSurface's counts only while it is in the scene. */
export function createCopyDrawWait(waitCounts: () => boolean): CopyDrawWait {
  let restarted = false
  let firstUndrawnRead: number | null = null
  const wait: CopyDrawWait = {
    get behind() {
      return restarted || (firstUndrawnRead !== null && waitCounts())
    },
    follow(next) {
      restarted = next
      if (next) firstUndrawnRead = null
    },
    land(firstRead) {
      if (restarted || firstUndrawnRead !== null) firstUndrawnRead = firstRead
    },
    drawn(read) {
      if (firstUndrawnRead === null || read < firstUndrawnRead) return false
      firstUndrawnRead = null
      return true
    },
    clear() {
      restarted = false
      firstUndrawnRead = null
    },
  }
  return wait
}
