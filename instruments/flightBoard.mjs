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

export async function waitForFlightBoardAtRest(page) {
  await page.waitForFunction(() =>
    ![...document.querySelectorAll('.l14-slot')].some(slot =>
      slot.getAnimations().some(animation => animation.playState === 'running')))
}
