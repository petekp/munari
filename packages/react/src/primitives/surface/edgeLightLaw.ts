// Edge light law — what an edge light is, how strong each part of it is and
// how it fades as the Surface crosses, for both renderers.
//
// The law: the page copy has no edge light, so the canvas shows none on the
// first frame it presents and none on the last. The crossing's own ramp cannot
// carry that: with no driver it steps from 0 to 1, and a landing hands the
// pixels back without drawing a frame at 0 (crossing.ts). So the light fades
// on a clock of its own, and a landing waits for it to go out. A Surface the
// canvas already presents when its light mounts, such as a SceneSurface,
// has no page copy to match and starts lit.
//
// Ownership: each renderer steps the fade before its draw, places the key and
// holds its own landing: SurfaceEdgeLightMeshes.tsx on three.js and
// gpu/surfaceEdgeLightDraw.ts on /gpu. Core holds the look's numbers
// (packages/core/src/chrome/edgeLight.ts). This module imports nothing, so
// either can load it.

/** Light along a Surface's rounded outline, from the canvas's key light. Each strength is 0 for none and 1 for the default. */
export interface SurfaceEdgeLight {
  /** Strength of the thin bright line on the outline. */
  readonly line?: number
  /** Strength of the light that falls outside the outline, onto what is behind the Surface. */
  readonly outerGlow?: number
  /** Strength of the light just inside the outline. */
  readonly innerGlow?: number
  /** How long the bright part of the line is on a straight edge, in CSS px. Default 128. */
  readonly highlightLength?: number
  /** sRGB hex. Default: the key light's own color. */
  readonly color?: string
}

// Half of it is where the highlight falls to 1/e.
const HIGHLIGHT_LENGTH_PX = 128

/** An edge light's numbers for one frame, with `share` of its strength. */
export function edgeLightValues(edgeLight: SurfaceEdgeLight, share: number) {
  const strength = (value = 1) => Math.max(value, 0) * share
  return {
    line: strength(edgeLight.line),
    outerGlow: strength(edgeLight.outerGlow),
    innerGlow: strength(edgeLight.innerGlow),
    highlightLength: Math.max(edgeLight.highlightLength ?? HIGHLIGHT_LENGTH_PX, 1),
  }
}

// Long enough not to read as a flash, short enough that a landing's wait is
// not felt as a delay. By eye, unmeasured.
const FADE_MS = 180
// A step this long is a stall, which the fade should not jump across.
const LONGEST_STEP_MS = 50
// A landing never waits longer than this, so a Surface that stops drawing
// mid-fade cannot keep its content from the page.
const LONGEST_LANDING_WAIT_MS = 500

export interface EdgeFadeFrame {
  readonly canvasMayDraw: boolean
  readonly targetInScene: boolean
  readonly progress: number
  /** ms */
  readonly time: number
}

export interface EdgeFade {
  /** The light's share this frame, 0 to 1. */
  step(frame: EdgeFadeFrame): number
  /** Whether the next frame's share differs. */
  moving(): boolean
  /** Whether a landing has to wait at `now`: the light was on in the last frame drawn. */
  holdsLanding(now: number): boolean
}

export function createEdgeFade(): EdgeFade {
  let level: number | null = null
  let target = 0
  let time = 0
  let waitingSince: number | null = null
  return {
    step(frame) {
      target = frame.canvasMayDraw && frame.targetInScene && frame.progress > 0 ? 1 : 0
      if (level === null) level = target
      else if (!frame.canvasMayDraw) level = 0
      else {
        const change = Math.min(Math.max(frame.time - time, 0), LONGEST_STEP_MS) / FADE_MS
        level = target > level ? Math.min(target, level + change) : Math.max(target, level - change)
      }
      time = frame.time
      if (target === 1) waitingSince = null
      return level * level * (3 - 2 * level)
    },
    moving: () => level !== null && level !== target,
    holdsLanding(now) {
      if (level === null || level <= 0) return false
      waitingSince ??= now
      return now - waitingSince < LONGEST_LANDING_WAIT_MS
    },
  }
}
