# plume

Local gate: `npm run gate:plume`. Opens the real `?scene=plume` route in
isolated flag-enabled Chrome, then a separate browser without the flag.

Full-cloud framebuffer samples at 0.5, 2, and 4 seconds must contain visible
particles. The probe then isolates real grains, chosen where their ink in the
pool's atlas is nearly opaque, by drawing each alone as a one-instance copy
with the same material: sprites must fit within 36px and have
an aspect ratio no greater than 2.5. Smoke puffs grow as they thin, and 16
real sprites at 4s top out at 27px, so the cap sits a third above what the
shader actually produces. The aspect clause is what rejects the former
22–40× strings; a stretched grain fails it at any diameter.
RGB must stay within alpha, with one byte of rounding tolerance. The cloud
must leave no visible pixels once its lifetime ends.

Smoke in flight must stay put while later typing reflows the text: a word
leaves, then more words on its line and a new line re-centre the text, and
the alpha-weighted centroid of frames drawn at one particle clock must move
less than 1px. The check first requires the word on the page to move more
than 10px. Native text and caret survive evaporation; Restore refills the
same grain pool with the same number of grains and visibly replays it. The
closed-by-default panel is the only page control; the gate checks focus restoration, all four effects and text actions. It
also checks plain backgrounds, viewport centering on desktop and 390px
mobile, equal typography across all text copies, intrinsic height changes,
and native scrolling with a stable caret. A mouse visitor's load focuses
the field with no ring, also when the window's focus event comes again,
and the framed scene loads and takes a click with no ring;
Shift+Tab back into it, or Tab from the site shell after focus leaves the
frame, draws the focus ring; a click does not, and clears it,
nor focus that returns to the field after typing. Text inside an open IME
composition holds past the release time and evaporates once committed, no
sooner than its hold; a candidate with its caret inside writes every letter
it shows; undo with the caret elsewhere keeps the identity of the text it
restores; and a letter typed over the same evaporated letter writes ink.
An emulated touch visitor's load leaves the field unfocused. The 35 tuning values are checked
against the native fields and renderer: type edits need fresh painted keys,
spacing must replay fewer grains into the same pool without changing sprite
size, and pointer response must change the measured drift.

Two clauses cover the 2026-08-31 smoke rework. Color retention writes text in
a purple ink against an orange particle swatch, then measures the hue of the
flying particles: at Tint 0 it must sit within 20 degrees of the ink and more
than 60 degrees from the swatch, and at Tint 1 within 20 degrees of the
swatch. Neither the page background nor the swatch can supply the measured
hue, so a shader that ignored the captured color would fail. Smoke keeps the
ink it left with, so each sample waits for the Restore's replay rather than
measuring smoke released before the ink changed. Character
release then switches the release unit to characters and types with a 40ms
delay: every non-whitespace grapheme must get its own anchor, at least half
must hold distinct clocks, and those clocks must span at least the typing
time minus the hold. The same run repeats the puff-shape and same-buffer
Restore clauses in character mode and times a getBoundingClientRect pass over
every anchor. Copy keeps fractional values and milliseconds; Reset keeps
the text. Maximum stagger must still end within a 600ms lifetime. The
no-flag DOM dissolve remains covered. `PLUME_ARTIFACT_DIR` saves the page
and transparent particle images. The usual capability skip policy and
`STRICT_CAPABILITY=1` apply.
