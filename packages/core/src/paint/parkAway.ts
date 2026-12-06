// Parking away — where a snapDOM host rests between rides: fixed at the top
// of the viewport, far off its left edge.
//
// The law: a host at rest overlaps no pixel of the page. Anywhere on screen
// it is a composited layer the page paints over, and Chrome moves the page
// content it overlaps into an overlap layer rasterized on its own. At the
// viewport origin, one text pixel below a held Surface read 130 on the page
// and 131 in the scene copy (gate:handoff-fidelity, 2026-12-06; platform.md
// #43). Content that overflows its Surface by less than this offset still
// reaches no pixel of the viewport, and no layout length comes near Chrome's
// limit of about 33.5 million px.
//
// Ownership: rasterizedSource parks its host here. The native rig stands the
// host at the origin while it rides (nativeRoute.ts), and the forwarder does
// for each hit test (paintStack.ts). An html-in-canvas host stays on screen,
// because a canvas child off the viewport never paints (platform.md #20).

export function parkAway(host: HTMLElement): void {
  host.style.left = '-100000px'
}
