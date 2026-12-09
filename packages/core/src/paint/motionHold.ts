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

export function hasRunningMotion(root: HTMLElement): boolean {
  return root.getAnimations?.({ subtree: true }).some(animation => animation.playState === 'running') ?? false
}

/**
 * Stop every animation now running in `root`'s subtree. Returns exactly the
 * ones stopped, which is what `releaseMotion` needs: one the consumer had
 * already paused was never in the list, and must not be started by a resume.
 */
export function holdMotion(root: HTMLElement): Animation[] {
  // Absent under a DOM stub (happy-dom, where the conformance suite runs),
  // checked the same way the raster carry checks for a blitter.
  if (!('getAnimations' in root)) return []
  const held = root.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' || landing.has(a))
  for (const animation of held) {
    landing.delete(animation)
    // pause() is pending until the next frame, and the time runs on until it
    // lands; setting the time back makes the pause exact. Without it the
    // snapDOM desk lift in Genie at DPR 2 differed by 10,804-10,818 px
    // against 8,609-8,613, three runs each (gate:handoff-fidelity,
    // 2026-12-05). A scroll-driven time is not a number and is left alone.
    const at = animation.currentTime
    animation.pause()
    if (Number.isFinite(at)) animation.currentTime = at
    copiesOf.set(animation, [])
  }
  return held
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
      if (!target) continue
      // A running original is matched by its start time, which keeps the two
      // in step for good. A current time set on a copy whose play is still
      // pending is applied a frame late: measured 2026-12-05 by
      // gate:handoff-fidelity, Genie's capture copy ran 1,783 ms against the
      // page's 1,800 ms when a lift held them.
      if (source.playState === 'running' && source.startTime !== null && source.timeline === target.timeline) {
        target.startTime = source.startTime
      } else if (source.currentTime === null || Number.isFinite(source.currentTime)) {
        // Scroll-driven CSS timelines expose non-numeric percentage progress and throw on assignment.
        target.currentTime = source.currentTime
      }
      if (source.playState !== 'paused') continue
      target.pause()
      const copies = copiesOf.get(source)
      if (copies && !copiesOf.has(target)) {
        copies.push(target)
        copiesOf.set(target, [])
      }
    }
  }
}

// Animations a landing paused at a capture's pose, until the frame after it.
// A hold that starts meanwhile takes them over, so its release resumes them.
const landing = new WeakSet<Animation>()

/**
 * Show every running animation in `root`'s subtree at the pose it had at
 * document-timeline time `at`, and run it on from that pose a frame later,
 * timed from the landing frame so no frame shows the pose twice.
 *
 * For content that kept moving after the capture another presenter shows:
 * the page takes it back at that capture's pose rather than ahead of it
 * (decisions.md #66). The pose is held by a pause through the frame that
 * shows it. Measured 2026-12-09 by gate:handoff-fidelity on
 * `fixture/root/motion-live` (Chrome 159): a running rewind to the right read
 * landed the bar one to two 60 Hz frames off in 6 of 6 runs, a paused one in
 * 0 of 4. The run resumes by start time, because `play()` starts a frame
 * late: read in each frame callback on both motion fixtures at DPR 2, a
 * `play()` resume held the landing pose one or two extra frames on 6 of 6
 * landings, and a start-time resume on 0 of 6.
 */
export function rewindMotion(root: HTMLElement, at: number): void {
  const timeline = root.ownerDocument.timeline
  const now = timeline?.currentTime ?? null
  if (now === null || !('getAnimations' in root)) return
  const ms = Number(now) - at
  if (!(ms > 0)) return
  const paused: Animation[] = []
  for (const animation of root.getAnimations({ subtree: true })) {
    if (animation.playState !== 'running' || animation.currentTime === null || animation.timeline !== timeline) continue
    const pose = Number(animation.currentTime) - ms
    animation.pause()
    animation.currentTime = pose
    landing.add(animation)
    paused.push(animation)
  }
  const view = root.ownerDocument.defaultView
  if (paused.length === 0 || !view) return
  const landedAt = Number(now)
  view.requestAnimationFrame(() => {
    for (const animation of paused) {
      if (!landing.delete(animation) || animation.playState !== 'paused') continue
      if (animation.playbackRate === 0 || animation.currentTime === null) animation.play()
      else animation.startTime = landedAt - Number(animation.currentTime) / animation.playbackRate
    }
  })
}

// A script's `element.animate()` has no name and is not cloned, so it has no
// counterpart in a copy.
function motionKey(animation: Animation): string | undefined {
  if ('animationName' in animation) return `animation ${String(animation.animationName)}`
  if ('transitionProperty' in animation) return `transition ${String(animation.transitionProperty)}`
  return undefined
}
