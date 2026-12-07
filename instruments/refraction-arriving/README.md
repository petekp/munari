# refraction-arriving

Local gate: the refraction scene's *arriving* document is a live layout
and it is the only thing on the sheet at the end of the crossing.
`npm run gate:refraction-arriving`.

That scene puts two documents in one material. Only one is presented;
the other is a Surface with `drawInScene={false}`, whose capture the sheet's
material samples through its `textureRef`. Both claims
fail silently — a stalled capture still draws, it just draws a picture,
and a transmission short of 1 leaves the leaving page faintly on top
forever.

The teeth are a figure switch inside the LEAVING document, square to
grid: the sheet must change at the start of the crossing (measured 6.8
on a 12×12 luminance signature) and must not change at the end (0.0).
Liveness has two clauses while the crossing is parked at its end and
nothing is touched. The arriving document's footer clock must change in
the sheet's pixels. And, with a CSS animation planted in the arriving
document, the arriving capture source must take at least 20 paints in a
second. The count is that source's own `drawElementImage` calls, so
another source's paints cannot satisfy it. The leaving source is live
during the crossing and its clock makes it paint about ten times a second.
With the arriving source set to `live: false`, both clauses fail: the
clock stays put and the source takes 0 paints. A live source takes about 60.

Screenshots pass `captureBeyondViewport: false`. With Puppeteer's default,
each clipped screenshot makes Chrome fire `loadingdone` on
`document.fonts`, and every capture source repaints for it (platform.md
#38). The clock clause's first grab then repainted a source set to
`live: false` before its second grab, so the clause passed on a stalled
capture.

Everything that reads the sheet's pixels at the end of the crossing
parks at t = 0.999, one step of the scrub short of the landing, because
at t = 1 there is no sheet left to read. The stage numbers there are
relief 8.3e-16, transmission 0.999997 and zoom 1.0000007 — the landing's
picture, still drawn from a texture.

A third clause checks the landing itself: at t = 1 the scene must hold
no mesh, the GL rect over the sheet must be empty, and the browser must
give a caret at all thirty points sampled across it, all of them inside
the arriving document. Both halves are needed, because a canvas that
still covers the sheet passes the caret test on its own — the pointer
relay lets the hit through to the DOM underneath. That was the scene's
real state until 2026-08-22: it lifted at any scrub above zero and never
landed, so a GL layer sat over the page forever and none of the words a
viewer had just watched arrive could be selected.

One more clause guards the crossing's own mechanics: the midpoint is a
front and not a crossfade. Of the cells where the two documents differ,
at least a quarter must match one of them exactly. A global blend scores
zero there by construction, and no simpler statistic works, because
contrast cannot tell a working bend from a broken blend: the revealed
part of the sheet is genuinely softer than either endpoint.

Read the measured share against the glass, not on its own. Everything
optical in the scene — the bend, the dispersion, the room reflection,
the rim — lives on the drop's meniscus, so most of what the drop covers
is the arriving page shown straight. The committed tuning measures 59%,
and it measures 59% with the mirror dragged to 0 and to its maximum
alike. The 25% floor leaves room to retune the drop.

Before the drop rewrite on 2026-08-22 the same front scored 37%: the
glass was then a relief of the leaving page's ink, so the reflection sat
on every glyph edge on the sheet rather than on a thin band.

What this gate no longer checks is the raking light. It used to sweep
the pointer the width of the panel and require that more than 2% of the
sheet's pixels moved by eight luminance units or more (measured 4.2%,
against a mean that shifted by 0.002 — the highlight lives on glyph
edges, so a mean is blind to it). The committed tuning now ships with
`sheenAmount` at 0, which multiplies the light out entirely, and the
pointer drives nothing else in the scene. Turn the sheen back up and the
check is worth restoring.

The gate also pins the law's three stage numbers at `t = 0.5` against
the material's own uniform nodes, and it stands in as a build check for
the scene's material: a material that fails to compile draws nothing and
the coverage clause reads 0 instead of the full rect.
