// Surface status messages — optional English for applications that display a
// Surface status `reason` or `waitingFor`, or a <Loading> entry's `reason`.
// Both entries export the same table.
//
// The law: only the public entries import this module, so a page that never
// calls `formatSurfaceStatusReason` ships none of it. Until 2026-12-12
// <Loading> built each fallback reason's English here, which put the table
// in every root page (tests/boundary.test.ts, gate:payload).

import { CAPTURE_UNAVAILABLE_REASON, LIVE_FALLBACK_PAGE_REASON, SOFTWARE_RENDERING_SKIPPED_REASON } from './surfaceSupport'
import { formOwnershipMessages } from '../domSnapshot'
import type { SurfaceStatusCode } from './surfaceStatus'
import { ELEMENT_COPY_LIMIT } from '../elementCopyContract'

const messages = {
  'canvas-missing': 'Mount a SurfaceCanvas for this Surface.',
  preparing: 'The Surface is waiting for its first scene frame.',
  offscreen: 'The Surface is outside the canvas capture area.',
  'capture-unavailable': CAPTURE_UNAVAILABLE_REASON,
  'adapter-unavailable': 'No WebGPU adapter is available.',
  'renderer-unavailable': 'The scene\'s renderer could not start or recover.',
  'material-unavailable': 'The Surface material failed to prepare. Check the material or replace it.',
  'material-attributes-missing': 'The material reads vertex attributes this Surface has not set, or set with another length than one value per vertex. Set each one with setExtraAttribute, or replace the material.',
  'software-rendering': SOFTWARE_RENDERING_SKIPPED_REASON,
  'live-fallback': LIVE_FALLBACK_PAGE_REASON,
  ...formOwnershipMessages,
  'unsupported-content': 'Embedded documents, audio, and custom or shadow DOM stay native.',
  'video-unsupported': 'Video stays on the page with the three.js entry. The /gpu entry can move it into the scene.',
  'video-capture-engine': 'Video handoff needs the native HTML-in-canvas capture engine.',
  'video-move-unavailable': 'This browser cannot move the video element without interrupting playback.',
  'video-controls': 'Video with native controls stays on the page.',
  'video-captions': 'Video with visible text tracks stays on the page.',
  'video-encrypted': 'Encrypted video stays on the page.',
  'video-source-unavailable': 'The browser could not load or decode this video.',
  'video-cross-origin': 'Use a same-origin video or enable CORS on both the video element and its server.',
  'video-frame-unavailable': 'The decoded video frame could not be prepared for capture.',
  'video-preparation-unavailable': 'The video preparation code could not load.',
  'table-part': 'A table row, cell or section lays out only inside its table. Capture the table.',
  'counter-outside': 'This content shows a CSS counter whose value comes from outside it. Capture the element that resets the counter.',
  'content-too-large': `Element capture copies at most ${ELEMENT_COPY_LIMIT} elements. Capture a smaller element.`,
  'no-single-box': 'An inline element can break across lines, and display: contents has no box. Capture an element around it.',
  'placement-scroll': 'The element scrolls apart from the canvas. Put the element and the canvas in the same scroll container.',
  'placement-transform': 'The element or an ancestor is rotated, skewed or flipped. Only axis-aligned elements with positive scale can be drawn in place.',
  'placement-effect': 'An ancestor the canvas does not share sets opacity, a filter, a blend, a mask or a clip that cuts the element. Move the effect onto an element that holds the canvas too.',
} satisfies Record<SurfaceStatusCode, string>

export function formatSurfaceStatusReason(code: SurfaceStatusCode): string {
  return messages[code]
}
