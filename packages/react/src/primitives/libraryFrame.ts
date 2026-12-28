// Library frame — the mark that tells the library's R3F frame callbacks from the app's.
//
// The law (decisions/canvas-frames.md #153): R3F keeps every callback of a
// canvas in one list, and a scroll draws a canvas that has one of the app's.
// So each callback the library adds is marked here, and any other counts.
//
// The fault: this first stood in canvasFrame.ts, which imports three/webgpu.
// Page-side modules that only needed the mark then loaded three's renderer
// with the page, and `surface loaded` grew by 8,695 B (2026-12-27). This module
// imports nothing at run time.
//
// Ownership: the module that adds a callback marks it. surfaceHostBridge.tsx asks.

import type { RenderCallback, RootState } from '@react-three/fiber'

const libraryCallbacks = new WeakSet<RenderCallback>()

export function libraryFrame(callback: RenderCallback): RenderCallback {
  libraryCallbacks.add(callback)
  return callback
}

export function isLibraryFrame(callback: RenderCallback): boolean {
  return libraryCallbacks.has(callback)
}

/** Whether the app runs a frame callback in this canvas, which may place things by a scroll. */
export function runsAppFrames({ internal }: RootState): boolean {
  return internal.subscribers.some(({ ref }) => !isLibraryFrame(ref.current))
}
