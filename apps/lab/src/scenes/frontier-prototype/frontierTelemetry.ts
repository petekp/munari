// Pure frontier telemetry, reduced-motion hook, and CSS-stage box helpers —
// split from `frontierStage.tsx` so `@petepetrash/munari/gpu` variants import zero Three.js.

import { useEffect, useState } from 'react'

export type FrontierVariantId = 'cmdk' | 'letterpress' | 'peel' | 'patchbay' | 'bounce'

export interface StageBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly localLeft: number
  readonly localTop: number
  readonly stageW: number
  readonly stageH: number
}

export function stageBoxOf(el: HTMLElement | null, canvasEl: HTMLElement | null): StageBox | null {
  if (!el || !canvasEl) return null
  const r = el.getBoundingClientRect()
  const c = canvasEl.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0 || c.width <= 0 || c.height <= 0) return null
  const localLeft = r.left - c.left
  const localTop = r.top - c.top
  return {
    x: localLeft + r.width * 0.5 - c.width * 0.5,
    y: c.height * 0.5 - (localTop + r.height * 0.5),
    w: r.width,
    h: r.height,
    localLeft,
    localTop,
    stageW: c.width,
    stageH: c.height,
  }
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => 'matchMedia' in globalThis && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(mq.matches)
    const onChange = () => setReduced(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return reduced
}

export interface FrontierTelemetry {
  rendersTotal: number
  rendersLastSecond: number
  lastFrameMs: number
  activeSurfaces: number
  dpr: number
}

export const frontierTelemetry: FrontierTelemetry = {
  rendersTotal: 0,
  rendersLastSecond: 0,
  lastFrameMs: 0,
  activeSurfaces: 0,
  dpr: 1,
}

type HudListener = () => void
const hudListeners = new Set<HudListener>()

export function subscribeFrontierHud(fn: HudListener): () => void {
  hudListeners.add(fn)
  return () => {
    hudListeners.delete(fn)
  }
}

export function notifyFrontierHud(): void {
  for (const fn of hudListeners) fn()
}

export function retainActiveSurface(): () => void {
  frontierTelemetry.activeSurfaces += 1
  notifyFrontierHud()
  let released = false
  return () => {
    if (released) return
    released = true
    frontierTelemetry.activeSurfaces = Math.max(0, frontierTelemetry.activeSurfaces - 1)
    notifyFrontierHud()
  }
}

let secBucket = 0
let bucketFrames = 0

export function resetFrontierFrameCounters(): void {
  frontierTelemetry.rendersTotal = 0
  frontierTelemetry.rendersLastSecond = 0
  frontierTelemetry.lastFrameMs = 0
  bucketFrames = 0
  secBucket = 0
  notifyFrontierHud()
}

export function recordFrontierRenderFrame(nowMs: number, frameDurationMs: number): void {
  frontierTelemetry.rendersTotal += 1
  frontierTelemetry.lastFrameMs = frameDurationMs
  if (secBucket === 0) secBucket = nowMs
  bucketFrames += 1
  if (nowMs - secBucket >= 1000) {
    frontierTelemetry.rendersLastSecond = bucketFrames
    bucketFrames = 0
    secBucket = nowMs
  }
  notifyFrontierHud()
}
