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
/** Pause a pre-read list of running animations and register them for copy tracking. */
export function pauseAnimations(animations: readonly Animation[]): Animation[] {
  const held: Animation[] = []
  for (const animation of animations) {
    // A synchronous blur/focusout handler may already have paused or cancelled this animation.
    if (animation.playState !== 'running') continue
    animation.pause()
    copiesOf.set(animation, [])
    held.push(animation)
  }
  return held
}

export function holdMotion(root: HTMLElement): Animation[] {
  return pauseAnimations(runningAnimations(root))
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
  if (animation.playState === 'paused') unpauseAtPose(animation)
  for (const copy of copies ?? []) resume(copy)
}

/** A Web Animations time in milliseconds; NaN for none, or for a scroll-driven percentage, which `Number()` makes NaN (Chrome 159). */
function millisecondsOf(time: CSSNumberish | null | undefined): number {
  return time === null || time === undefined ? Number.NaN : Number(time)
}

/** The end of `animation`'s effect; one with no effect ends at zero (Web Animations, "associated effect end"). */
function effectEnd(animation: Animation): number {
  return Number(animation.effect?.getComputedTiming().endTime ?? 0)
}

/**
 * Whether `play()` leaves `animation` at `pose`. It moves a time outside the
 * effect to the effect's start or end, and for a reversed effect with no end
 * it throws instead (Web Animations, "play an animation").
 */
function playKeepsPose(animation: Animation, pose: number): boolean {
  const rate = animation.playbackRate
  if (rate === 0) return true
  const end = effectEnd(animation)
  return rate > 0 ? pose >= 0 && pose < end : pose > 0 && pose <= end
}

/**
 * Unpause a paused animation at the pose it holds. A hold can stop one at
 * the end the copy showed and then see it started again, so the release
 * finds it at or past its end, where `play()` would start it over, or
 * reversed with no end at zero, where `play()` throws. Such an animation
 * finishes where it stands.
 */
function unpauseAtPose(animation: Animation): void {
  const pose = millisecondsOf(animation.currentTime)
  // No time, or one that is not milliseconds, such as a scroll-driven animation's percentage, is left to play().
  // Inside the effect, play() keeps the pose at any rate.
  if (!Number.isFinite(pose) || (pose > 0 && pose < effectEnd(animation))) {
    animation.play()
    return
  }
  // A rate change still pending decides what play() does here; setting the time applies it.
  if (animation.pending) animation.currentTime = pose
  if (playKeepsPose(animation, pose)) {
    animation.play()
    return
  }
  const rate = animation.playbackRate
  // finish() lands exactly on the end, where a start time computed from the timeline can fall short of it.
  if (pose === (rate > 0 ? effectEnd(animation) : 0)) {
    animation.finish()
    return
  }
  const now = millisecondsOf(animation.timeline?.currentTime)
  // With no active timeline nothing can run it, and play() would move it, so it stays where it is.
  if (!Number.isFinite(now)) return
  const startTime = now - pose / rate
  if (Number.isFinite(startTime)) animation.startTime = startTime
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
 * place. Only elements with an animation in either tree are paired: asking
 * each element of a large card for its own animations costs more than asking
 * the tree once.
 */
export function matchMotion(from: HTMLElement, to: HTMLElement): void {
  if (!('getAnimations' in from)) return
  const animated = new Set([...animatedIn(from), ...animatedIn(to)])
  if (animated.size === 0) return
  const originals: Element[] = [from, ...from.querySelectorAll('*')]
  const copies: Element[] = [to, ...to.querySelectorAll('*')]
  const pairs = originals.map((original, index) => [original, copies[index]] as const)
  matchMotionPairs(pairs.filter(([original, copy]) => animated.has(original) || (copy !== undefined && animated.has(copy))))
}

/** The elements in `root`, itself included, with an animation. */
function animatedIn(root: HTMLElement): Element[] {
  return root.getAnimations({ subtree: true }).flatMap(({ effect }) => effect && 'target' in effect && effect.target instanceof Element ? [effect.target] : [])
}

/**
 * `matchMotion` for a copy whose tree differs from its original's, such as a
 * copy that leaves out or replaces subtrees: each original with the copy that
 * stands for it. A pair with no copy is skipped.
 */
export function matchMotionPairs(pairs: Iterable<readonly [Element, Element | undefined]>): void {
  for (const [original, copy] of pairs) {
    if (!copy || !('getAnimations' in original)) continue
    const sources = original.getAnimations()
    let targets = animationsByName(copy)
    if (sources.some((source) => 'animationName' in source && !targets.has(motionKey(source) ?? ''))) {
      restartAnimations(copy)
      targets = animationsByName(copy)
    }
    for (const source of sources) {
      const key = motionKey(source)
      const target = key === undefined ? undefined : targets.get(key)?.shift()
      if (target) matchAnimation(source, target)
    }
    // Paused to match an animation that has since ended.
    for (const left of targets.values()) for (const target of left) if (target.playState === 'paused') target.cancel()
  }
}

function animationsByName(element: Element): Map<string, Animation[]> {
  const found = new Map<string, Animation[]>()
  for (const animation of element.getAnimations()) {
    const key = motionKey(animation)
    if (key === undefined) continue
    const same = found.get(key)
    if (same) same.push(animation)
    else found.set(key, [animation])
  }
  return found
}

/**
 * Starts a kept copy's CSS animations over. One that ended is gone from
 * `getAnimations()`, and CSS starts it again only when its name changes, so
 * the copy of an original that plays it again has none to match.
 */
function restartAnimations(copy: Element): void {
  if (!(copy instanceof HTMLElement || copy instanceof SVGElement)) return
  const { style } = copy
  const had = copy.hasAttribute('style')
  const [name, priority] = [style.getPropertyValue('animation-name'), style.getPropertyPriority('animation-name')]
  style.setProperty('animation-name', 'none', 'important')
  // Reading the animations applies the style, which drops the old ones.
  copy.getAnimations()
  if (name) style.setProperty('animation-name', name, priority)
  else style.removeProperty('animation-name')
  // Chrome 159 leaves an empty attribute unless something reads it first.
  if (!had && copy.hasAttribute('style')) copy.removeAttribute('style')
}

function matchAnimation(source: Animation, target: Animation): void {
  // An original that runs, or whose pause has yet to land, is matched by its
  // start time, which keeps the two in step for good; a pending pause on both
  // lands on the same frame at the same pose. A current time set on a copy
  // whose play is still pending is applied a frame late: measured 2026-12-05
  // by gate:handoff-fidelity, Genie's capture copy ran 1,783 ms against the
  // page's 1,800 ms when a lift held them.
  const inStep = (source.playState === 'running' || source.pending) && source.startTime !== null && source.timeline === target.timeline
  if (inStep) target.startTime = source.startTime
  // Scroll-driven CSS timelines expose non-numeric percentage progress and throw on assignment.
  else if (source.currentTime !== null && Number.isFinite(source.currentTime)) {
    // Paused first: a time set on a running animation moves on from there until its pause lands.
    target.pause()
    target.currentTime = source.currentTime
  }
  if (source.playState !== 'paused') {
    // Also a copy kept from an earlier hold, which paused it and no longer owes it a release.
    if (target.playState === 'paused') unpauseAtPose(target)
    return
  }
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
    if (animation.playState !== 'running' || animation.playbackRate === 0 || animation.currentTime === null || animation.timeline !== timeline) continue
    const pose = Number(animation.currentTime) - ms * animation.playbackRate
    // An animation that play() would move, or throw on, runs on from the pose without a pause.
    const keeps = playKeepsPose(animation, pose)
    if (keeps) animation.pause()
    animation.currentTime = pose
    if (keeps) unpauseAtPose(animation)
  }
}

// ── stopping at a copy's poses ───────────────────────────────

/**
 * Each animation's current time when a copy read it: the pose the copy
 * shows. Keyed weakly, so a copy kept in a history keeps no animation alive.
 */
export type MotionPoses = WeakMap<Animation, number>

/**
 * The current time of each of `animations` on the document timeline, read
 * now. A copy reads them in the task that reads its animated looks, so they
 * are the poses it shows, even while a pause or play is pending (decisions.md #125).
 */
export function readMotionPoses(animations: Iterable<Animation>): MotionPoses {
  const timeline = globalThis.document?.timeline
  const poses: MotionPoses = new WeakMap()
  for (const animation of animations) {
    // A scroll-driven animation's time is a percentage of its scroll, which no hold stops.
    if (animation.timeline !== timeline || animation.currentTime === null) continue
    poses.set(animation, Number(animation.currentTime))
  }
  return poses
}

/** Motion `stopMotionAt` keeps still. */
export interface StoppedMotion {
  /** Moves each stopped animation to its pose in another copy, ahead or back. */
  moveTo(poses: MotionPoses): void
  /** Runs the motion on from where it stands. */
  resume(): void
}

/**
 * Stops the animations running in `root` at the poses a copy read
 * (`readMotionPoses`); returns what moves them to another copy's poses and
 * runs them on. Setting the time of an animation whose pause is pending
 * completes the pause at that time, so each pose holds from this task on.
 * An animation the copy did not read stops where the next frame finds it.
 * An exclusive ElementSurface passes it to its element's page hold, so the
 * element lands where the scene's copy showed it (decisions.md #125).
 *
 * A pose is set, never derived from a time: a copy read during a stop, then
 * shown after an upload moved the stop to a newer copy, shows the older
 * pose. Classifying such a copy by its read time put the landing 28 px from
 * the scene's bar on m2 in 1 of 3 runs and 66 px in CI (Chrome 159 and 158,
 * gate:gpu `hold motion native @1x`, 2026-12-13).
 */
export function stopMotionAt(root: HTMLElement, poses: MotionPoses): StoppedMotion {
  const held = holdMotion(root)
  const moveTo = (next: MotionPoses) => {
    for (const animation of held) {
      const time = next.get(animation)
      // Setting the time of a cancelled animation would revive it paused, and the resume would play it.
      if (time === undefined || animation.currentTime === null) continue
      animation.currentTime = time
      for (const copy of copiesOf.get(animation) ?? []) if (copy.currentTime !== null) copy.currentTime = time
    }
  }
  moveTo(poses)
  return { moveTo, resume: () => releaseMotion(held) }
}

// A script's `element.animate()` has no name and is not cloned, so it has no
// counterpart in a copy.
function motionKey(animation: Animation): string | undefined {
  if ('animationName' in animation) return `animation ${String(animation.animationName)}`
  if ('transitionProperty' in animation) return `transition ${String(animation.transitionProperty)}`
  return undefined
}
