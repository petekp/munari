# crystal-pointer

Local gate: the key you SEE under the crystal cursor's tip is the key the
click reaches. `npm run gate:crystal-pointer`.

The crystal scene floats a cut solid of glass over the whole page — a real
stone with a crown, a girdle and a pavilion, not a picture of one — and
traces a ray through it: into a crown facet, bouncing between the inside
faces until its light runs out, then out through the pavilion and across the
air gap to the page. At the pointer's own hotspot the page arrives 48.1
CSS px away from where the hand is, against a 52 px key pitch on the pad
underneath. The DOM never moved, so a click delivered at the hand's own
coordinates lands on the next key down from the one the eye picked. The scene
closes that by handing Munari's relay the same trace the shader drew with,
through the authored `raycast` prop.

That is two copies of one function, which is the shape of bug this repo is
worst at noticing: the picture comes from the shader, so it stays perfect
while the copies drift, and only the click goes somewhere nobody looked.
`crystalLaw.test.ts` checks the CPU copy alone and never reads the shader.
Only this gate compares the two, because they only ever meet in a browser.

Six clauses. With the scene's correction switch off, a click at a key's
own layout box types that key — which also fixes the frame the other two are
measured in. With it on, the same click types a DIFFERENT key. Then the
pixels: two frames grabbed with the hand held still, one per switch
position, so the crystal's pose is identical in both and everything optical
cancels in the difference. What is left is the hover twin moving from one
key to another, drawn through the same glass, and the tip has to sit inside
the patch that came on.

Measured 2026-08-26 at the committed tuning, aiming at G: 2100 px came on
and 1535 px went off across the window, and inside a 6 px disc at the
hotspot 23 px came on against 0 that went off. The disc's count scales with
`scalePx` and has to be re-derived when the stone changes size — at
`scalePx: 9.75` the same disc read 50 px.

"Came on" means DARKER. The pad is lit paper and the highlighted key fills
near-black, so the sign that says which way the highlight moved is a palette
fact, not a physical one. `SIGN` in `__diff` is the only place it lives.

The last clause counts pixels rather than averaging their brightness, and
that is not a detail. An average over the same disc is a tug of war: the
disc is a fixed 6 px circle and the hotspot sits inside the silhouette, so
part of it reads undisplaced page that gets darker as the old key's
highlight leaves. A count ignores that; an average would need its floor
retuned every time the edge profile moved.

This clause failed once at a flat-topped version of the solid, and the
reason is worth keeping. A slab with parallel faces deviates nothing at
normal incidence, so a flat top is a window over its interior and a lens
only at its rim — 12 px in along the arrow's axis there were zero displaced
pixels at all. The median displacement over the crystal's interior pixels
was 2.7 px against 21.2 at the hotspot. The fix was the shape, not the gate:
crown facets sprung from the girdle now cover 78% of the outline's area and
the same median is 130 px. The stone was later cut a pavilion as well, so
the exit face is not flat either.

The fifth clause moves the hand, and the four above are why it has to. They
all hold the hand still, which is not a simplification but a blind spot: the
raycast reads the pose the last DRAWN frame used, so with the hand parked the
pose and the pointer cannot disagree, and every clause reads the one case that
works. Sweeping 360 px at about 1000 px/s puts the drawn pose a frame behind
the hand, and the clause records where the relay actually delivered each move.

Measured 2026-08-26: 67 px median from the hand and 99 px worst, against a
ceiling of 130 and a designed bend of 48.1. Tracing the HAND's position
through a crystal that has not caught up to it read 160 px median and 180
worst, and held a key lit for 19 of 46 samples against 38 — keys three away
from the cursor lighting up, with long stretches of nothing lit at all.

The reading comes off the relayed event rather than off which key is lit,
and that is the same trap the pixel clauses set for themselves. When the
correction is wrong it mostly returns no correction, and the key under an
UNcorrected pointer sits 12 px from the hand — so the lit-key reading scores
the broken build better than the fixed one. Hop-to-hop between lit keys fails
for the matching reason: the highlight drops out too often to measure a hop
across.

The sixth clause asks whether the caustic reaches the page at all. The
scene's light is steep — 75 degrees over a solid 187 px across — so the
shadow lies almost entirely under the stone and the caustic is what the page
is supposed to show. The measurement is the caustic's own knob turned to
zero and back: one term changes, so every pixel that moves moved because of
it, and nothing has to be masked off the stone.

It exists because the caustic drew NOTHING for as long as it had been
written. It inverted the light map with a single Newton step to find which
ray landed on a pixel, but that map's image is a sliver of page mostly
hidden under the stone; from any pixel outside the sliver the step landed
where no ray enters, the guard on the Jacobian never opened, and the gain
was zero on every pixel of every frame. Three `toContain` pins in
`crystalLaw.test.ts` passed the entire time, because the code they name was
present and correct and never ran. Measured 2026-08-27 after the rewrite:
peak +52/255 over 4275 px; before it, +0 over 0.

Inverting it properly is not a tuning fix. At a fold the map is many-to-one
and the iteration has no fixed point to find — light landing in two places
at once has to be SCATTERED into the page, which is a second pass and not a
fragment. What is drawn instead is the band a lens actually makes: keyed on
the same silhouette distance the shadow is keyed on, weighted by the outline
gradient against the light so only the far side lights, and carving the
shadow it brightens so the light it adds is light the shadow lost.

No clause asks where the HAND's key ended up. It sounds like a
second independent reading and is not one — the two keys differ and the
glass is one function of position, so "B is under the tip" already says G is
not.

The first clause has teeth beyond the scene. Munari's canvas gate swallows
the browser's own click after a press it already relayed, and it decides by
coordinate. An uncorrected press puts the relay's retelling within a pixel
of the hand, so the retelling was what got eaten — hover correct, press
correct, nothing typed. `CanvasPointerGate.tsx` now checks `isRelayed`
first, and this clause is what would catch that guard being dropped.
