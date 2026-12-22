# ride-glyph

Run `npm run probe:ride-glyph` to check, on a page with no Munari code, that a
fixed composited box under a 0.3 px translated ancestor draws the handoff
fixture's form differently from the page, at DPR 1 and 2 and for either
`transform-origin`, while a box inside the slot, a sibling with the slot's
geometry, and the fixed box with the form 260 px further right draw it exactly
(decisions.md #113). It prints each count and fails when one of those facts
stops holding. `RIDE_GLYPH_FAULT=no-shift` drops the shift and must fail. It
compares page paint only.
