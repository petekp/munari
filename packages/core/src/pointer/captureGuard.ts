// Capture guard — decides whether content on a Surface may hold the real pointer.
//
// The law: the press decides. A press the browser gave the content is the
// content's own, so a capture of it stays, a finger's implicit one included, and
// the content hears the moves and the release wherever the hand goes, as on the
// page. Any other press belongs to the renderer canvas. There the guard gives a
// capture back as soon as it is granted, and a consumer that asks again on its
// next move, as react-resizable-panels does, is refused again.
//
// The fault: the guard once gave back every capture. On a flat `/gpu` card or
// `SceneSurface` under HTML-in-canvas, where the browser presses the content
// itself, a finger or a captured mouse that left the card was lost: the content
// heard 6 moves of 13 and no release (Chrome 159, 2026-12-27). Without a guard, a
// card the relay presses heard each move twice, once from the browser and once
// from the relay.
//
// Ownership: each binding guards the roots it makes for content. Every page with
// a Surface downloads this module before its renderer, so it notes presses
// itself. followPress.ts would add 0.9 kB there. A release that nobody hears
// does no harm, because the next press on the content decides again. The window
// is listened to only during a press, so it never keeps a removed root alive.

export function guardPointerCapture(host: HTMLElement): () => void {
  const browserPresses = new Set<number>()
  const listening = new AbortController()
  const options = { capture: true, signal: listening.signal }
  const stopHearingReleases = () => {
    window.removeEventListener('pointerup', forget, true)
    window.removeEventListener('pointercancel', forget, true)
  }
  const forget = ({ isTrusted, pointerId }: PointerEvent) => {
    if (!isTrusted) return
    browserPresses.delete(pointerId)
    if (browserPresses.size === 0) stopHearingReleases()
  }
  host.addEventListener('pointerdown', ({ isTrusted, pointerId }) => {
    if (!isTrusted) {
      browserPresses.delete(pointerId)
      return
    }
    browserPresses.add(pointerId)
    window.addEventListener('pointerup', forget, true)
    window.addEventListener('pointercancel', forget, true)
  }, options)
  host.addEventListener('gotpointercapture', ({ target, pointerId }) => {
    if (browserPresses.has(pointerId)) return
    if (target instanceof Element) target.releasePointerCapture?.(pointerId)
  }, options)
  return () => {
    listening.abort()
    stopHearingReleases()
  }
}
