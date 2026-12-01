// Capture engine names — the labels `window.__munari.engine()` reports.
// The lab returns the installed engine's own `name`, so a gate that asks
// which engine answered must compare against that name. A literal in each gate
// went stale silently when the lab reported 'native' instead (2026-11-27 to
// 2026-12-01). `CaptureEngine['name']` is a literal union in core, so `satisfies`
// below fails typecheck when an engine is renamed or removed.
import type { CaptureEngine } from '@munari/core'
import type { Page } from 'puppeteer-core'

declare global {
  interface Window {
    /** The lab's handle; its full type is Window['__munari'] in apps/lab/src/lib/devGlobals.ts. */
    __munari?: { engine(): string }
  }
}

export const HTML_IN_CANVAS_ENGINE = 'html-in-canvas' satisfies CaptureEngine['name']
export const SNAPDOM_ENGINE = 'snapdom' satisfies CaptureEngine['name']

export async function reportedEngine(page: Page): Promise<string | null> {
  return page.evaluate(() => window.__munari?.engine() ?? null)
}

export async function assertEngine(page: Page, snapdom: boolean): Promise<void> {
  const expected = snapdom ? SNAPDOM_ENGINE : HTML_IN_CANVAS_ENGINE
  const actual = await reportedEngine(page)
  if (actual !== expected) throw new Error(`asked for the ${expected} engine and the lab reports ${actual}`)
}

export async function isHtmlInCanvasActive(page: Page): Promise<boolean> {
  const hasDrawElementImage = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
  return hasDrawElementImage && await reportedEngine(page) === HTML_IN_CANVAS_ENGINE
}
