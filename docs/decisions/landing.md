# Landing order of overlapping Surfaces

<a id="111"></a>

## #111 — Overlapping Surfaces that cross together land together

The canvas sits above the page, so a Surface's page copy shows only where the canvas draws nothing. When two overlapping Surfaces cross at once and the lower one draws color first, its card covers the page copy of the upper one, which vanishes until its own first color draw. On gpu-studio's materials tab with the page-first entry, Backdrop Signal landed before Glass Refract and hid it for 1 to 2 submissions in 5 of 8 cold switches (`probe:lift-cover`, both capture engines, DPR 1 and 2, main 12973df5, 2026-12-10). The reverse order is wrong for a Surface that reads the backdrop: glass that lands first refracts a canvas that does not yet hold the Surface below it.

`landingWithheld` (`@munari/core`) decides, on each submission, which Surfaces still showing their page copy must withhold their color draws. A Surface that could draw color waits while:

- an overlapping Surface stacked above it still shows its page copy over the area the lower Surface's card covers, or
- it reads the backdrop and an overlapping Surface stacked below it has not landed.

Surfaces that do not block each other land on the same submission. An opaque upper Surface may land first, because it hides only what it should. A Surface that already landed no longer holds the page, so it constrains nothing.

The /gpu binding records one entry per Surface that holds the page and can still land: its card quad's bounding box on the canvas, its page box, and its stacking rank in draw order (the backdrop pass after the base pass, then #102's order). It runs the law after reveal sections, so a section's deadline release (#108) is never delayed. A member of a section that is still waiting, or retired, is left to its section and does not take part. A Surface that has lifted for longer than the bound no longer holds back the Surfaces below it, so a lift that cannot finish, such as one whose material failed, does not delay each overlapping lift. A withheld Surface keeps its page hold, because the hold drops only on a color draw in `gl`. Its ramp stays at 0 while it is withheld, so its first color draw lines up with its page copy.

Each Surface waits at most 2 s, timed from its first withheld submission, and then lands as before. A submission on which a withheld Surface cannot draw does not restart its clock. A withheld Surface still shows its page copy, so waiting delays only scene looks. Landing at the bound hides content until the other Surface lands: a lower Surface hides the page copy of the one above it, and released glass covers the page copy of the Surface below it. So the bound should outlast slow lifts.

A 500 ms bound released the lower Surface while a slow lift above it was still on its way. In `probe:lift-cover`, Backdrop Signal then hid Glass Refract for 3 to 4 submissions. On CI this happened in 8 of 8 switches with the glass held for its first 20 frames. The card below waited 521 to 849 ms there before the bound released it; on m2, 20 frames took about 330 ms. On m2 at 16x CPU throttling, it happened with no fault in 2 of 8 cold switches, and the glass took about 3.3 s to land. Without a fault on CI, the lower Surface already waited up to 377 ms.

Measured on m2 on 2026-12-10, with both capture engines at DPR 1 and 2:

- In the fixture's cold switches, no case showed in 8 of 8; main showed landed-first in 5 of 8. The law withheld 7 Surfaces, for 13 to 36 ms each.
- Under the `late-glass` stress, which keeps the glass off the canvas for 750 ms after it could first draw, no case showed in 8 of 8 switches. Waits were 750 to 851 ms, and up to 1,272 ms at 10x CPU throttling. With the bound at 500 ms or 250 ms, the stress showed landed-first in 8 of 8.
- On CI, the same stress showed no case in 8 of 8 switches, with waits of 783 to 1,352 ms. With the bound at 500 ms or 250 ms, it showed landed-first in 8 of 8, for 1 to 7 submissions.
- With no fault at 16x and 20x CPU throttling, 4 of the 13 withheld Surfaces waited the full 2 s bound, so a machine that slow can still see the case. The fixture counts only covers of Glass Refract by Backdrop Signal, and at 20x, 2 switches ended before that pair landed.
- Across every `/gpu` lab scene, no case showed in 102 loads. On main, tear-planner showed landed-first in 3 of 3 snapDOM loads.
- The law took under 0.1 ms per submission at the median and at most 0.3 ms. The browser's timer resolves 0.1 ms.

Not covered: a Surface that already landed still hides the page copy of a Surface lifting above it, for that Surface's whole lift, and a scene draw hides a Surface held on the page for good the same way. No ordering of first draws fixes those; the canvas would have to leave a hole over page-held Surfaces stacked above a scene draw. Coverage is the card quad, so a shadow or a deformed mesh that spreads past it is not counted. A section's members and the Surfaces outside it are not ordered against each other: an admitted member can still cover a non-member lifting above it, because holding the member back would delay its section.

`tests/conformance/transfer/landing.test.ts` checks the law, and `surfaceLanding.test.tsx` fails when the binding stops withholding or advances a withheld Surface's ramp. `surfaceLanding.test.tsx` also fails when a lift past the bound keeps holding back the Surface below it. `probe:lift-cover` fails in its fixture on any case, under its `late-glass` stress too. Its `landed-first` fault switches the law off, and its `short-landing-wait` fault sets the bound to 250 ms. Each must show landed-first in every switch.
