# Decisions: Surface status

Rules for what a Surface reports about its presentation and why. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="117"></a>

## #117 — Both entries report one SurfaceStatus

The root and `/gpu` entries export the same `SurfaceStatus`, `SurfacePresentation` and status codes from `primitives/surface/surfaceStatus.ts`, and each builds its status through that module's `surfaceStatus`. `supported` is false exactly when `reason` names a refusal, a state the author or browser has to change. `waitingFor` names a wait only while a supported Surface asked into the scene still shows its page. A refusal outranks a wait. Codes are bare strings; `formatSurfaceStatusReason` holds the English for both entries.

Before this, root reported `reason` as a sentence and `/gpu` as `{ code }` with waits mixed in, so every `/gpu` caller filtered `'preparing'` and `'canvas-missing'` back out, and a non-exclusive `/gpu` Surface reported `'none'` where root reported `null` (review G4, 2026-12-11). `tests/surfaceTypes.tsx` asserts the two entries' types are identical, and `surfaceStatus.test.tsx` runs the same cases against both bindings.

A `/gpu` Surface derives one presentation value and reports it through `status.presentation`, `onPresentationChange` and the frame context's `presentation`: `'scene'` once the scene holds it, otherwise `'page'`, or `null` for a Surface with no page slot (`exclusive={false}`). Before this, status reported `null` for such a Surface while `onPresentationChange` reported `'page'` (review C-11, 2026-12-12). `probe:surface-status` fails when a scene-only Surface's callback and status disagree as it enters and leaves the scene.

The `/gpu` entry checks content only once a Surface is asked into the scene, so its content refusals appear with the request; root checks content at mount.
