// useRestClock — the Three.js SurfaceCanvas follows a rest clock: every
// frame while it is active, on demand once it rests (restClockWork.ts).

import type { RestClock } from '../restClock'
import { useRestClockWork } from '../restClockWork'
import { useSurfaceHostContext } from './surfaceHostContext'

/** Keeps the enclosing SurfaceCanvas drawing every frame while `clock` is active. Call it inside the canvas. */
export function useRestClock(clock: RestClock): void {
  useRestClockWork(clock, useSurfaceHostContext())
}
