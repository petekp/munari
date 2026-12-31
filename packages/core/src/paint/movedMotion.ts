// Moved motion — the CSS animations that a move of the content restarted.
//
// The law: an animation that was already showing when Munari moved the content
// changed nothing on screen by starting again, so its `animationstart` asks
// for no capture. One that starts by itself, or whose delay was still running,
// does.
//
// The fault, 2026-12-31: Safari has no `moveBefore`, so the content's move into
// the capture root restarts each of its animations. Genie's circle window fired
// nine `animationstart` events a frame after its lift, and the capture that
// answered them ran during the flight (Safari 27.2, M5).
//
// Ownership: this module knows which animations a move left running.
// rasterizedSource.ts says when a move happened and what a start asks for.

export interface MovedMotion {
  /** Remembers the animations now showing on the content, which a move has just placed. */
  hold(): void
  /** Whether `change` is the start of one of them. Each start counts once. */
  isStart(change: Event | MutationRecord): boolean
}

const isShowing = (animation: Animation) => {
  const timing = animation.effect?.getComputedTiming()
  return timing !== undefined && Number(timing.localTime ?? 0) >= (timing.delay ?? 0)
}

export function createMovedMotion(element: HTMLElement): MovedMotion {
  let moved = new Set<Animation>()
  return {
    hold: () => {
      moved = new Set(element.getAnimations?.({ subtree: true }).filter(isShowing))
    },
    isStart: (change) => {
      if (moved.size === 0 || change.type !== 'animationstart' || !(change instanceof AnimationEvent)) return false
      for (const animation of moved) {
        const { effect } = animation
        const isIts = animation instanceof CSSAnimation && effect instanceof KeyframeEffect &&
          animation.animationName === change.animationName &&
          effect.target === change.target && (effect.pseudoElement ?? '') === change.pseudoElement
        // A page that restarts an animation cancels the one held here.
        if (isIts && animation.playState !== 'idle') return moved.delete(animation)
      }
      return false
    },
  }
}
