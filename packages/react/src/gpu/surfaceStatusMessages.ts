// Optional text for applications that display a Surface status reason.

import { CAPTURE_UNAVAILABLE_REASON, LIVE_FALLBACK_PAGE_REASON, SOFTWARE_RENDERING_SKIPPED_REASON } from '../primitives/surface/surfaceSupport'
import { formOwnershipMessages } from '../primitives/domSnapshot'

const messages = {
  'canvas-missing': 'Mount a SurfaceCanvas for this Surface.',
  preparing: 'The Surface is waiting for its first scene frame.',
  offscreen: 'The Surface is outside the canvas capture area.',
  'capture-unavailable': CAPTURE_UNAVAILABLE_REASON,
  'adapter-unavailable': 'No WebGPU adapter is available.',
  'renderer-unavailable': 'The WebGPU renderer could not start or recover.',
  'material-unavailable': 'The Surface material failed to prepare. Check the material or replace it.',
  'software-rendering': SOFTWARE_RENDERING_SKIPPED_REASON,
  'live-fallback': LIVE_FALLBACK_PAGE_REASON,
  ...formOwnershipMessages,
  'unsupported-content': 'Embedded documents, audio, and custom or shadow DOM stay native.',
  'video-capture-engine': 'Video handoff needs the native HTML-in-canvas capture engine.',
  'video-move-unavailable': 'This browser cannot move the video element without interrupting playback.',
  'video-controls': 'Video with native controls stays on the page.',
  'video-captions': 'Video with visible text tracks stays on the page.',
  'video-encrypted': 'Encrypted video stays on the page.',
  'video-source-unavailable': 'The browser could not load or decode this video.',
  'video-cross-origin': 'Use a same-origin video or enable CORS on both the video element and its server.',
  'video-frame-unavailable': 'The decoded video frame could not be prepared for capture.',
  'video-preparation-unavailable': 'The video preparation code could not load.',
}

export type SurfaceStatusCode = keyof typeof messages

export function formatSurfaceStatusReason(code: SurfaceStatusCode): string {
  return messages[code]
}
