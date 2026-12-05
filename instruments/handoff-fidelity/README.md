# Handoff fidelity

Run `npm run gate:handoff-fidelity`. It fails when a handoff changes any
pixel the user sees. A handoff moves a Surface between the page and the scene.

The gate records every page frame with the platform recorder (BeginFrame on
Linux, the screencast elsewhere; `recorders.mjs`). A strip at the top left of
each frame names how many Surfaces the scene holds and how many hold changes
have happened (`holdMarker.ts`). For each hold change, the last page frame
before it is compared with the next 6 page frames. The comparison covers the
Surface's box plus the outlines and shadows the page paints. Any differing
pixel fails. A recording that misses a page frame in a window is retried and
then refused (`handoffPlan.ts`).

## Cases

The fixture page (`handoffFixture.tsx`, served by `fixturePlugin.mjs`) holds
a small form. It runs on the `/gpu` entry and the root entry, each on both
capture engines at device scale 1 and 2. Each layout hands the form to the
scene and back three times:

- with nothing focused or selected,
- with a keyboard focus ring on the email field,
- with text selected in the note,
- growing the form by half a pixel while the scene holds it, then landing.
  The line below the Surface joins the compared region, so a page slot that
  kept its old height shows as that line moving.

The layouts put the form at whole pixels, at a top of 0.25 px, at 0.5 px with
an 18.5 px note, with the canvas starting at 0.5 px, and with a canvas
461.7 px tall.

On snapDOM, the selection step excepts the highlight a snapDOM copy does not
draw (decisions.md #91). A differing pixel is excepted only when one frame
shows the page with the selection and the other the page without it, both
exactly, so text that moves in the copy still fails. The report counts the
excepted pixels.

The lab scenes in `cases.mjs` are driven through the control a user presses.
A scene whose own motion starts at the handoff is judged on its first frame
only. Scenes that hand off only when the page loads, and scenes that hand off
only during a drag, are not covered.

## Settings

- `STRICT_CAPABILITY=1` fails when html-in-canvas is unavailable, instead of
  skipping the native engine.
- `HANDOFF_FIDELITY_ONLY=<regular expression>` runs the cases whose name
  matches, such as `'^fixture/root/whole native dpr1'`.
- `HANDOFF_FIDELITY_OUT=<folder>` sets where `report.json` and the frames go.
  Each failing handoff saves one image: the reference frame, the worst
  frame, and the differing pixels in red.
- `HANDOFF_FIDELITY_FAULT=<fault>` serves a deliberate fault through
  `sourcePatches.mjs`. The run passes only when, in every recording on an
  engine the fault reaches, each step and direction the fault names has a
  failing handoff. The faults are `focus-twin` (no `[data-focus-visible]`
  twin; the /gpu lifting copy under snapDOM), `half-pixel` (the scene copy drawn half a pixel low; both
  engines) and `selection-hold` (the selection dropped at the handoff;
  html-in-canvas, page to scene).
- `HANDOFF_FIDELITY_CLEAN=<report.json>` is required with a fault: the report
  of a run of the same cases without it. A fault run fails when a handoff it
  names did not pass in that report, because a handoff that already fails
  proves nothing about the fault. Narrow `HANDOFF_FIDELITY_ONLY` to cases
  that pass clean.
- `HANDOFF_FIDELITY_PREVIOUS=<report.json>` sets the earlier report that the
  regression list compares with. Without it, a run compares with this
  checkout's baseline, kept in the system temp folder. The run prints every
  handoff that passed there and fails now or is missing, and fails if there
  is one, so a regression in a row the change did not target still shows. Each run
  without a fault updates the baseline, except that a regressed handoff
  keeps its passing entry, so the next run lists it again. A recording
  the earlier report lacks is named and not compared. Delete the baseline
  file to start over. Fault runs neither read nor update it
  (`regressionReport.mjs`, `regressions.ts`).

## In CI

The `handoff-fidelity` job in `.github/workflows/ci.yml` runs the whole gate
with `continue-on-error`, so a failure does not fail the workflow. It uploads
the report and the failing frames as the `handoff-fidelity` artifact. Each push
to main saves its baseline to the Actions cache, and the next run restores the
newest one, so the regression list compares with the last run on main.

## Limits

The clock freeze stops `performance.now` and animation-frame timestamps.
CSS animations, video and the compositor keep running, so a page element
that animates by itself shows as a difference. The gate checks pixels only.
It does not check that focus, selection or input stay with the element.
