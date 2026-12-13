// Motion hold — stopping the clocks a frozen capture cannot follow.
//
// The law: while a canvas holds a Surface's content, that content's
// declarative motion stands still, and it resumes where it stopped.
//
// A capture is one instant. A source that is not `live` shows that instant
// for as long as the canvas has the content, while the content itself keeps
// moving — so the lift steps backwards by however long the capture took, and
// the return jumps forward by however long the canvas held it. Measured
// 2026-09-13: an `infinite linear` dash animation in captured content ran
// -44.5 to -50.0 of a 100-unit period across the 260ms after a lift, never
// stopping (decisions.md #66).
//
// Declarative motion only. CSS animations, CSS transitions and Web
// Animations are the ones the platform can hold and resume EXACTLY —
// `pause()` keeps the timeline where it is and `play()` takes it from there,
// which is the difference between continuing and jumping. A consumer's own
// requestAnimationFrame loop and a playing <video> have no such handle, and
// stopping either is not a capture engine's business.
//
// Core owns the primitive; the binding owns which roots a crossing covers
// and when, `live` content included (decisions.md #66).

/** Every animation running in `root`'s subtree. */
export function runningAnimations(root: HTMLElement): Animation[] {
  // Absent under a DOM stub (happy-dom, where the conformance suite runs),
  // checked the same way the raster carry checks for a blitter.
  if (!('getAnimations' in root)) return []
  return root.getAnimations({ subtree: true }).filter((animation) => animation.playState === 'running')
}

export function hasRunningMotion(root: HTMLElement): boolean {
  return runningAnimations(root).length > 0
}

/**
 * Stop every animation now running in `root`'s subtree, on the next frame and
 * at that frame's pose. Returns exactly the ones stopped, which is what
 * `releaseMotion` needs: one the consumer had already paused was never in the
 * list, and must not be started by a resume.
 *
 * Each pause stays pending until the next frame lands it. Chrome can draw a
 * page frame's composited animation at a later time than `document.timeline`
 * reads, so a pause completed at the timeline's time steps the content back
 * as it stops. Measured 2026-12-10 on m2 by gate:handoff-fidelity (Chrome 159,
 * the motion fixtures on both entries and engines at DPR 1 and 2): one frame
 * of travel back on 38 of 64 recorded lifts in two runs, and on 0 of 88 in
 * three runs with the pause pending (decisions.md #66). Until
 * the pause lands, the pose the DOM reports is not the one the page stops
 * at: `matchMotion` gives a copy the same pending pause, and a rasterized
 * capture waits for `motionSettling`.
 */
export function holdMotion(root: HTMLElement): Animation[] {
  const held = runningAnimations(root)
  for (const animation of held) {
    animation.pause()
    copiesOf.set(animation, [])
  }
  return held
}

/**
 * Resolves once every pending pause and play in `root`'s subtree has landed,
 * or null when none is pending. A pose read before then is not the pose the
 * page goes on to show.
 */
export function motionSettling(root: HTMLElement): Promise<void> | null {
  if (!('getAnimations' in root)) return null
  const pending = root.getAnimations({ subtree: true }).filter((animation) => animation.pending)
  if (pending.length === 0) return null
  // A cancelled animation rejects its ready promise; it has no pose left to wait for.
  return Promise.all(pending.map((animation) => animation.ready.catch(() => undefined))).then(() => undefined)
}

// Every animation a hold is keeping still, with the copies `matchMotion`
// paused to match it — so a copy made mid-hold resumes when its original
// does. Without this the copy is paused with no release owed to it: measured
// 2026-09-13 on a 4.8 s CSS animation, the capture root's copy made on a
// return stayed paused ~1.5 s behind the live node, and the next lift
// captured it — every second lift, on both engines (decisions.md #66).
const copiesOf = new WeakMap<Animation, Animation[]>()

function resume(animation: Animation): void {
  const copies = copiesOf.get(animation)
  copiesOf.delete(animation)
  if (animation.playState === 'paused') animation.play()
  for (const copy of copies ?? []) resume(copy)
}

/**
 * Let a hold go. Only what is still paused resumes — `play()` on one that
 * finished or was cancelled meanwhile would start it over, which is the
 * jump this whole module exists to prevent.
 */
export function releaseMotion(held: readonly Animation[]): void {
  for (const animation of held) resume(animation)
}

/**
 * Put a copy's declarative motion where the original's is.
 *
 * A cloned subtree's CSS animations start over from zero — measured
 * 2026-09-13 as a page copy coming back at `currentTime` 8 ms while the
 * content it stood in for was held at 1917 ms. Whatever the copy is FOR, it
 * is standing in for the original's pixels, so it has to be at the
 * original's pose, and if the original is held the copy is held with it.
 *
 * Both trees must be structural clones, so elements line up by index. Their
 * animations line up only by name: `getAnimations()` lists running
 * transitions first, and a fresh clone has none. Measured 2026-10-09 by
 * gate:capture-engines, pairing by slot put an opacity transition's 284 ms
 * on the copy's keyframe animation, which the original held at 683 ms. Call
 * it AFTER inserting the copy: a disconnected element has no animations to
 * place.
 */
export function matchMotion(from: HTMLElement, to: HTMLElement): void {
  if (!('getAnimations' in from)) return
  const originals: Element[] = [from, ...from.querySelectorAll('*')]
  const copies: Element[] = [to, ...to.querySelectorAll('*')]
  for (const [index, original] of originals.entries()) {
    const copy = copies[index]
    if (!copy) return
    const sources = original.getAnimations()
    if (sources.length === 0) continue
    const targets = new Map<string, Animation[]>()
    for (const target of copy.getAnimations()) {
      const key = motionKey(target)
      if (key === undefined) continue
      const same = targets.get(key)
      if (same) same.push(target)
      else targets.set(key, [target])
    }
    for (const source of sources) {
      const key = motionKey(source)
      const target = key === undefined ? undefined : targets.get(key)?.shift()
      if (target) matchAnimation(source, target)
    }
  }
}

function matchAnimation(source: Animation, target: Animation): void {
  // An original that runs, or whose pause has yet to land, is matched by its
  // start time, which keeps the two in step for good; a pending pause on both
  // lands on the same frame at the same pose. A current time set on a copy
  // whose play is still pending is applied a frame late: measured 2026-12-05
  // by gate:handoff-fidelity, Genie's capture copy ran 1,783 ms against the
  // page's 1,800 ms when a lift held them.
  if ((source.playState === 'running' || source.pending) && source.startTime !== null && source.timeline === target.timeline) {
    target.startTime = source.startTime
  } else if (source.currentTime === null || Number.isFinite(source.currentTime)) {
    // Scroll-driven CSS timelines expose non-numeric percentage progress and throw on assignment.
    target.currentTime = source.currentTime
  }
  if (source.playState !== 'paused') return
  target.pause()
  const copies = copiesOf.get(source)
  if (copies && !copiesOf.has(target)) {
    copies.push(target)
    copiesOf.set(target, [])
  }
}

/**
 * Show every running animation in `root`'s subtree at the pose it had at
 * document-timeline time `at`, and run it on from there (decisions.md #66).
 *
 * Each animation pauses, takes the pose and plays again in the same task, so
 * its play is pending: the frame that first draws it shows the pose, and the
 * next frame shows it one frame on. A start time set from `document.timeline`
 * skips poses, likely because Chrome draws a composited animation by the
 * compositor's frame time, which runs ahead of the timeline. A
 * pause kept past this task also leaves paused the capture copy that
 * `matchMotion` paused to match, and the next lift shows that copy at the old
 * pose. Measured 2026-12-10 on m2 (Chrome 159, native, the `motion-live`
 * fixtures at DPR 1 and 2), reading the bar's edge in each recorded frame: a
 * start time set on the next frame ran 9 of 12 landings on two or three
 * frames of travel, `play()` on the next frame held the pose an extra frame on
 * 12 of 12, and `play()` in this task ran on one frame on 12 of 12.
 */
export function rewindMotion(root: HTMLElement, at: number): void {
  const timeline = root.ownerDocument.timeline
  const now = timeline?.currentTime ?? null
  if (now === null || !('getAnimations' in root)) return
  const ms = Number(now) - at
  if (!(ms > 0)) return
  for (const animation of root.getAnimations({ subtree: true })) {
    if (animation.playState !== 'running' || animation.currentTime === null || animation.timeline !== timeline) continue
    const pose = Number(animation.currentTime) - ms * animation.playbackRate
    const end = Number(animation.effect?.getComputedTiming().endTime ?? Infinity)
    // play() moves a time outside the effect to its start or end, and throws
    // for a reversed effect with no end; such an animation runs on from the pose.
    const playKeepsPose = animation.playbackRate > 0 ? pose >= 0 : animation.playbackRate < 0 && pose > 0 && pose <= end && Number.isFinite(end)
    if (playKeepsPose) animation.pause()
    animation.currentTime = pose
    if (playKeepsPose) animation.play()
  }
}

/** The document timeline's time, the clock CSS animations and `rewindMotion` run on. */
export function documentTime(): number {
  return Number(document.timeline?.currentTime ?? performance.now())
}

/**
 * A span in which a hold kept motion stopped at its pose of document time
 * `at`: stopped at `from`, and running on from that pose at `until`.
 */
export interface MotionStop {
  readonly at: number
  readonly from: number
  readonly until: number
}

/**
 * The document time at which motion that has run on through `stops` (oldest
 * first) passes the pose it stood at when read at `readAt`. A stop delays
 * every pose after its `at` by the time it held, and a read during a stop
 * saw the pose of `at`, which motion leaves at `until`.
 */
export function poseTimeAfterStops(readAt: number, stops: readonly MotionStop[]): number {
  let time = readAt
  for (const stop of stops) {
    if (readAt >= stop.until) continue
    time = readAt >= stop.from ? stop.until : time + stop.until - stop.at
  }
  return time
}

/** Motion `stopMotionAt` keeps still. */
export interface StoppedMotion {
  /** Moves the stopped motion to its pose of document time `at`, ahead or back. */
  moveTo(at: number): void
  /** Runs the motion on from where it stands. */
  resume(): void
}

/**
 * Rewinds the running animations in `root` to their pose at document-timeline
 * time `at` and stops them there; returns what runs them on from that pose.
 * An exclusive ElementSurface passes it to its element's page hold, so the
 * element lands where the scene's copy, read at `at`, showed it
 * (decisions.md #125).
 */
export function stopMotionAt(root: HTMLElement, at: number): StoppedMotion {
  rewindMotion(root, at)
  const held = holdMotion(root)
  let pose = at
  return {
    moveTo(next) {
      for (const animation of held) {
        if (animation.currentTime === null) continue
        animation.currentTime = Number(animation.currentTime) + (next - pose) * animation.playbackRate
        for (const copy of copiesOf.get(animation) ?? []) copy.currentTime = animation.currentTime
      }
      pose = next
    },
    resume: () => releaseMotion(held),
  }
}

// A script's `element.animate()` has no name and is not cloned, so it has no
// counterpart in a copy.
function motionKey(animation: Animation): string | undefined {
  if ('animationName' in animation) return `animation ${String(animation.animationName)}`
  if ('transitionProperty' in animation) return `transition ${String(animation.transitionProperty)}`
  return undefined
}
