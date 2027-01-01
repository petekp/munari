// Capture engine status — the lab installs snapDOM in main.tsx. This reports
// the installed HTML engine, which can differ from a Surface’s direct media path.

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
