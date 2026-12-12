// Hostless report — the one development warning for a Surface.Mesh drawn outside a
// SurfaceCanvas.
//
// Outside a SurfaceCanvas, WebGPURenderer's output pass reports its internal
// target during every draw, so a canvas draw looks like an off-screen draw and
// needs the frame tail only SurfaceCanvas provides (decisions.md #69, #72).
// Without one, no presenter can release the page.

import { isDevelopmentRuntime } from '../../lib/developmentRuntime'

let reportedHostless = false

export function reportHostless(): void {
  if (reportedHostless || !isDevelopmentRuntime()) return
  reportedHostless = true
  console.error(
    'munari: <Surface.Mesh> drew outside a <SurfaceCanvas>, so it cannot prove a frame reached the screen ' +
      'and its page is never released. Render it inside <SurfaceCanvas>.',
  )
}
