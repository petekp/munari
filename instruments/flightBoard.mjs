// Flight board rest — the wait a runner makes before it aims at a Flight card.
//
// A delete or a move slides every displaced card to its new slot over 230 ms
// (`playFlip` in apps/lab/src/scenes/flight/Flight.tsx). Puppeteer reads a
// control's box and then sends the press, so a box read during the slide
// sends the press to where the control was. Hosted CI run 46826363584
// (2026-12-02) timed out waiting for a second delete. An amd64 container on
// m2 reproduced it: 2 of 55 presses made during a slide landed on the aimed
// card's title instead of its delete button, which floated the card. With
// this wait, 0 of 60 presses were made during a slide and none missed.
// The lab handled each press where it landed; only the aim was stale.
//
// Runners own when they aim. The lab owns the slide and its duration.

// Flight is up once its deck is dealt and, where WebGPU exists, its canvas
// has drawn (SurfaceCanvas schedules a frame after onReady). A press before
// that takes the plain carry or the plain delete. The site shell loads Flight
// in an iframe with its own renderer, so a runner that opens the shell waits
// for this inside the frame too.
export function flightReady() {
  return document.querySelectorAll('.l14-slot').length === 9 &&
    (!('gpu' in navigator) || (window.__munari?.gpuStats?.('flight')?.renderCount ?? 0) > 0)
}

export async function waitForFlightBoardAtRest(page) {
  await page.waitForFunction(() =>
    ![...document.querySelectorAll('.l14-slot')].some(slot =>
      slot.getAnimations().some(animation => animation.playState === 'running')))
}

// The float has stopped moving once its plate holds still for 300 ms.
export function waitForFloatAtRest(page) {
  return page.waitForFunction(() => {
    const f = window.__flight?.flight.current
    if (f?.mode !== 'float') return false
    const at = `${f.plate.p.x.toFixed(2)},${f.plate.p.y.toFixed(2)},${f.plate.p.z.toFixed(2)}`
    const now = performance.now()
    if (at !== window.__floatAt) {
      window.__floatAt = at
      window.__floatSince = now
    }
    return now - window.__floatSince >= 300
  }, { timeout: 6_000, polling: 50 }).then(() => true, () => false)
}
