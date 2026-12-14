// useRestClock — the WebGPU SurfaceCanvas follows a rest clock: every frame
// while it is active, on demand once it rests (restClockWork.ts).

import { use } from 'react'
import type { RestClock } from '../primitives/restClock'
import { useRestClockWork } from '../primitives/restClockWork'
import { GpuHostContext } from './host'

/** Keeps the enclosing SurfaceCanvas drawing every frame while `clock` is active. Call it inside the canvas. */
export function useRestClock(clock: RestClock): void {
  useRestClockWork(clock, use(GpuHostContext))
}
