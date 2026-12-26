// Device pixel rounding — the whole device px the page gives a length or a
// position.
//
// The law: a value goes back on the browser's layout grid, 1/64 device px,
// before it is rounded half up. A box measured in CSS px and multiplied by the
// device scale carries float error, so an exact half can read just under it:
// 302.5 device px, read as 302.499, draws 303 rows on the page. Rounded as
// read, a form 214.17 px tall lost its last row at device scale 3 (m2,
// 2026-12-25, gate:handoff-fidelity). A corner computed through a camera
// projection carries the same error, and drew a root Surface one row above the
// page at 1x (headless Chrome 159, 2026-12-05).
//
// It is a module of its own because the first download and the code loaded on
// demand both use it. In pixelGrid.ts it made the bundler split a /gpu app's
// first download into more files, 1.9 KB larger in gzip (gate:payload
// dynamicDriver, 2026-12-25).

const LAYOUT_UNITS_PER_PX = 64

/** Rounds a length or position in device px the way the page does. */
export function roundDevicePx(v: number): number {
  return Math.round(Math.round(v * LAYOUT_UNITS_PER_PX) / LAYOUT_UNITS_PER_PX)
}
