# plume

Local gate: `npm run gate:plume`. Opens the real `?scene=plume` route in
isolated flag-enabled Chrome, then a separate browser without the flag.

Full-cloud framebuffer samples at 0.5, 2, and 4 seconds must contain visible
particles. The probe then isolates real ink quads with the existing geometry's
draw range, without changing the shader: sprites must fit within 36px and have
an aspect ratio no greater than 2.5. Smoke puffs grow as they thin, and 16
real sprites at 4s top out at 27px, so the cap sits a third above what the
shader actually produces. The aspect clause is what rejects the former
22–40× strings; a stretched grain fails it at any diameter.
RGB must stay within alpha, with one byte of rounding tolerance. The cloud
must leave no visible pixels once its lifetime ends.

Native text and caret survive evaporation; Restore restamps the same buffer
and visibly replays it. The closed-by-default panel is the only page control;
the gate checks focus restoration, all four effects and text actions. It
also checks plain backgrounds, viewport centering on desktop and 390px
mobile, equal typography across all text copies, intrinsic height changes,
and native scrolling with a stable caret. The 36 tuning values are checked
against the native fields and renderer: type edits need fresh painted keys,
spacing must not change sprite size, and pointer response must change the
measured drift.

Two clauses cover the 2026-08-31 smoke rework. Color retention writes text in
a purple ink against an orange particle swatch, then measures the hue of the
flying particles: at Tint 0 it must sit within 20 degrees of the ink and more
than 60 degrees from the swatch, and at Tint 1 within 20 degrees of the
swatch. Neither the page background nor the swatch can supply the measured
hue, so a shader that ignored the captured color would fail. Character
release then switches the release unit to characters and types with a 40ms
delay: every non-whitespace grapheme must get its own anchor, at least half
must hold distinct clocks, and those clocks must span at least the typing
time minus the hold. The same run repeats the puff-shape and same-buffer
Restore clauses in character mode and times a getBoundingClientRect pass over
every anchor. Copy keeps fractional values and milliseconds; Reset keeps
the text. Maximum stagger must still end within a 600ms lifetime and a
150ms reduced-motion fade. Reduced motion and the no-flag DOM dissolve
remain covered. `PLUME_ARTIFACT_DIR` saves the page
and transparent particle images. The usual capability skip policy and
`STRICT_CAPABILITY=1` apply.
