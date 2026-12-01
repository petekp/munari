// Text canvas — a hidden, connected canvas that draws text the way the page does.
//
// The law: canvas text takes its optical size and variation settings from the
// canvas element's computed style, never from the `font` string. A detached
// canvas has no computed style, so Bodoni Moda drew at the font's default
// optical size, with heavier hairlines than the native run: 1.16x the native
// ink and 1.21x its edge energy on the Light headline, 1.11x and 1.19x on the
// lamp headline (instruments/ink-masks, 2026-12-01). The canvas stays in the
// document while it draws, and each run's own settings are copied onto it
// before its font is set, because runs inside one headline can differ.
//
// Ownership: this module owns attaching the canvas and copying the settings.
// Callers own the canvas size, the drawing and removing the canvas afterward.
// An OffscreenCanvas has no style to take them from; none is used for text.

export interface TextSettings {
  readonly variationSettings: string
  readonly opticalSizing: string
}

export function readTextSettings(style: CSSStyleDeclaration): TextSettings {
  return { variationSettings: style.fontVariationSettings, opticalSizing: style.fontOpticalSizing }
}

/** A canvas inside `host`, hidden. The caller removes it once it has read its pixels. */
export function attachTextCanvas(host: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.style.display = 'none'
  host.append(canvas)
  return canvas
}

/** Call before setting `context.font` for a run. */
export function applyTextSettings(canvas: HTMLCanvasElement, settings: TextSettings): void {
  canvas.style.fontVariationSettings = settings.variationSettings
  canvas.style.fontOpticalSizing = settings.opticalSizing
}
