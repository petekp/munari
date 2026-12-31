// Shared source members — the part of a DOM texture source that no capture
// engine answers for itself.
//
// Ownership: `domTextureSource.ts` owns the body these come from. An engine
// spreads them, then adds or replaces the members it answers.

import type { CaptureCanvas } from './domTextureSource'

/** The `DomTextureSource` members every engine answers from the shared body. */
export function sharedSourceMembers(body: CaptureCanvas) {
  return {
    sourceId: body.sourceId,
    canvas: body.canvas,
    element: body.element,
    scale: body.scale,
    rasterScale: body.rasterScale,
    size: body.size,
    paintedSize: body.paintedSize,
    currentPaint: body.currentPaint,
    nextRead: body.nextRead,
    subscribePaint: body.subscribePaint,
    subscribeRecut: body.subscribeRecut,
    boxStore: body.boxStore,
    paintPlacement: body.paintPlacement,
    setScale: body.setScale,
    setRasterScale: body.setRasterScale,
    setSize: body.setSize,
    setPad: body.setPad,
    resettle: body.resettle,
    painted: body.painted,
    // An engine that does not watch the DOM has no record to drop.
    swapContent: (swap: () => boolean) => { swap(); return false },
    paintCount: body.paintCount,
  }
}
