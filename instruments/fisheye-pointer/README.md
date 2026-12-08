# fisheye-pointer

Local gate: deformed-pose hit testing, pressed with a real mouse.
`npm run gate:fisheye-pointer`.

Drives the lab's fisheye scene (`?scene=fisheye`), a 28-row triage
queue whose mesh is warped on the CPU by an anchored magnifying lens
that scales BOTH axes by the same local factor (fisheyeLaw.ts). At the
scene's defaults the lens moves a rim row by 60px — nearly three 22px
rows — and moves off-center targets sideways by 85–107px, so the
warped and flat predictions name different targets on both axes and a
press can only satisfy one. The scene's `window.__fisheye` probe
computes expected screen points from the law and the live panel rect;
the runner supplies trusted clicks and keystrokes and judges which
handler ran.

The judged clauses: a flat-lens click reaches its own row through the
native route, as a trusted event (liveness, decisions.md #39), clicks
at three displaced row centers under a held lens reach the rows whose
pixels are there, a click where the FLAT map
says row 12 lives reaches the row the law says is presented there (the
y counter-clause a flat-pose raycast would pass), the done button —
107px off its flat x — fires its own handler without triggering its
row while a press at its FLAT x hits only the row (the x clause and
counter-clause), hover at a displaced center stamps `data-hover` on
the displaced row, a click on the displaced filter input lands focus
and five real keystrokes narrow the queue (no key is ever forwarded —
focus routing is the whole test), and with the lens riding the live
cursor the fixed-point row takes both hover and click while the
amplitude is engaged. That last clause drives a deliberately coarse
event stream (~50px per event over 22px rows): each event raycasts the
pose of the frame it arrived in, so before the presenter's re-route
(decisions.md #33) the settled hover sat more than
a row stale and never corrected — the clause is the browser proof that
routing now follows the presented pose after the hand stops. A
vertex-shader warp — geometry flat, pixels bent — fails every
displaced clause and passes the counter-clauses.
