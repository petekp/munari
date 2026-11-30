// Capture engine status — displays whether Surface capture runs through native
// Chrome HTML-in-canvas or the automatic snapDOM fallback (`@petepetrash/munari/gpu`).

import { captureEngine, supportsCapture } from '@petepetrash/munari/gpu'
import { Status } from './system'

export function CaptureEngineStatus() {
  if (!supportsCapture()) {
    return <Status status="unavailable">Standard HTML</Status>
  }
  if (captureEngine().name === 'html-in-canvas') {
    return <Status status="live">HTML-in-canvas</Status>
  }
  return <Status status="fallback">snapDOM</Status>
}
