export interface CanvasDrawClock {
  /** Resolves on the first animation frame after `canvas` drew a frame that started after `since`. */
  after(since: number, canvas: HTMLCanvasElement, limitFrames?: number): Promise<void>
}

declare global {
  var __canvasDrawn: CanvasDrawClock
}

export function installCanvasDrawClock(): void
export function afterRootFrame(page: { evaluate(fn: () => Promise<void>): Promise<void> }): Promise<void>
