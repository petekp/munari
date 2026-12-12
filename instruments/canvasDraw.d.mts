export interface CanvasDrawClock {
  /** Resolves on the first animation frame after `canvas` (any canvas when it is null) drew a frame that started after `since`. */
  after(since?: number, canvas?: HTMLCanvasElement | null, limitFrames?: number): Promise<void>
}

declare global {
  var __canvasDrawn: CanvasDrawClock
}

export function installCanvasDrawClock(): void
export function afterRootFrame(page: { evaluate(fn: () => Promise<void>): Promise<void> }): Promise<void>
