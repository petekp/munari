# plume

Gate: `npm run gate:plume`. Opens the real `?scene=plume` route in
isolated flag-enabled Chrome, then a separate browser without the flag. It
runs on a GPU machine, such as the M2: its pixel and timing thresholds were
measured there.

CI runs the shorter `npm run gate:plume-flow` in
`.github/workflows/plume.yml`, on WebGPU and then with
`MUNARI_BACKEND=webgl2` on three's WebGL 2 backend. It requires the backend
it asked for, then types the sentence with expiry held, so every word is
still in the pool however slowly the runner sends the words. The cloud must be
visible with valid premultiplied alpha at 0.5, 2 and 4 seconds. Once the
lifetime ends the field must be empty, no sooner than the newest flight's
lifetime less 0.1 s, with no pixels, no flights, and a stopped particle
clock. The page times the emptying itself, and the wait fails if it never
read a flight. Restore, pressed from the panel, must put the text back and
refill the same pool with flights released after the press, and each must
stay up until the oldest passes 60% of its lifetime. The replay must draw
more than 95% of the typed flight's pixels when that flight is drawn with
every grain at its last word's clock, the field must empty again with focus
on the panel and leave it there, and
then end like the typed flight. It reads the particle framebuffer, so it does not
see a page style that hides the canvas. GitHub's SwiftShader runners run the
full gate 2–3 times slower, measured 2026-12-16, and its clauses that depend
on typing speed or fixed waits fail there. Every other clause below runs only
in the full gate: isolated sprite shape, reflow, layout and typography,
panel, effects and tuning, character release, focus, composition, mobile, and
the no-flag fallback.

The pool retires flights by the wall clock. The gate holds that expiry while
it samples flights at pinned ages, and through the clauses that draw one
flight several times: reflow, particle tuning and the pointer, and character
release. The flow holds it from before the first key, so every typed word is
still in the pool when it is read, and the full gate from before the Restore
whose flights it first samples. The Restores sampled straight after the
press, the flow's and the full gate's color and replay clauses, are watched
in the page from the press: the frame that finds the oldest
flight past 60% of its lifetime holds the pool before it expires anything,
so no round trip from Node or gap between frames sits between the release
and the hold. On every frame that does expire flights, each must leave on
the first frame past its lifetime and on none before; the stopped-pool
check fails on any that did not.
`SLOWCPU=<n>` throttles each page's main thread by that factor through
Chrome's CPU throttling, to rehearse a slow runner on the M2.
`GL=swiftshader` draws WebGL with SwiftShader, the software renderer CI's
runners use. Typed words leave one by one and spread further the slower they
were typed, which is why the replay is compared at one clock.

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
than 10px. Native text and caret survive evaporation until every unit has
gone. While the field has focus, released letters stay unblurred at the
trace opacity the panel sets, both in flight and after; when focus leaves,
they return to Ghost ink's opacity while in flight and to none after. On
the no-flag path they hide as they rise. Once every unit has gone, the
field empties, also on the no-flag path, and undo and redo leave it empty.
A field typed in keeps focus at the emptying. An emptying while the window
has no focus focuses the new field when the window gets it back, unless the
window has lost focus again. A return to another control the visitor chose
keeps focus there, then and on later returns.
The drawn copies follow the field's scroll, and a replay starts the new
field at the top. Restore then puts the text back, refills the same grain pool with the same
number of grains, and visibly replays it. A tuning change, an effect switch
and Reset after the field empties replay its text too, split under the
tuning of the moment. A space typed into the emptied field stays there
and keeps that text, and a selection in the field holds the emptying until
it closes. A letter typed over part of that selection holds it until the
letter has gone too. Clear discards the text, so Restore after it leaves the field
empty, whether or not the page had already emptied. The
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
An emulated touch visitor's load leaves the field unfocused. The 36 tuning values are checked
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
