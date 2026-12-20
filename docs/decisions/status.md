# Decisions: Surface status

Rules for what a Surface reports about its presentation and why. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="117"></a>

## #117 — Both entries report one SurfaceStatus

The root and `/gpu` entries export the same `SurfaceStatus`, `SurfacePresentation` and status codes from `primitives/surface/surfaceStatus.ts`, and each builds its status through that module's `surfaceStatus`. `supported` is false exactly when `reason` names a refusal, a state the author or browser has to change. `waitingFor` names a wait only while a supported Surface asked into the scene still shows its page. A refusal outranks a wait. Codes are bare strings; `formatSurfaceStatusReason` holds the English for both entries.

Before this, root reported `reason` as a sentence and `/gpu` as `{ code }` with waits mixed in, so every `/gpu` caller filtered `'preparing'` and `'canvas-missing'` back out, and a non-exclusive `/gpu` Surface reported `'none'` where root reported `null` (review G4, 2026-12-11). `tests/surfaceTypes.tsx` asserts the two entries' types are identical, and `surfaceStatus.test.tsx` runs the same cases against both bindings.

A `/gpu` Surface derives one presentation value and reports it through `status.presentation`, `onPresentationChange` and the frame context's `presentation`: `'scene'` once the scene holds it, otherwise `'page'`, or `null` for a Surface with no page slot (`exclusive={false}`). Before this, status reported `null` for such a Surface while `onPresentationChange` reported `'page'` (review C-11, 2026-12-12). `probe:surface-status` fails when a scene-only Surface's callback and status disagree as it enters and leaves the scene.

The `/gpu` entry checks content only once a Surface is asked into the scene, so its content refusals appear with the request; root checks content at mount.

<a id="130"></a>

## #130 — A page reads the browser's refusal of its Surfaces in one place

`useSurfaceBrowserRefusal()`, on the root entry and on `/gpu`, returns a refusal that the visitor's browser causes for any mounted Surface or three.js `SurfaceCanvas`, or `null` while it causes none. These are `capture-unavailable`, `adapter-unavailable`, `renderer-unavailable`, `software-rendering`, `video-capture-engine` and `video-move-unavailable`; when they differ, the first in that order wins. A refusal the author can fix does not count. That includes `material-unavailable`, which a failed material import or a shader that never compiles raises on every browser. Every refusal code is classified in `primitives/surface/browserRefusal.ts`, so a new code fails the typecheck until it is. A `/gpu` Surface reads its refusal through the resolver its `onStatusChange` uses (`resolveGpuSurfaceStatus`); a root `SurfaceRoot` reads it through the resolver `useSurfaceStatus()` uses (`rootSurfaceStatus`), so the page's answer and a Surface's status agree. A three.js `SurfaceCanvas` registers its own refusal too, because a canvas can draw captures with no Surface (`useElementCapture`). Each registers one reader for its mount whether or not anything observes its status. The page's answer is computed only while a component reads it, at most once per microtask checkpoint, and its readers re-render only when it changes.

Before this, a page knew only `supportsCapture()`, which is true wherever a capture engine runs. Where capture worked and the renderer refused, the lab's Selection scene showed the browser's plain highlight and no notice said the glass was missing (gate:degraded with `DEGRADED_RENDERER=1`, M2, 2026-12-15). Only 2 of the lab's 13 `/gpu` scene folders read a Surface's status.

Evidence: `gate:degraded` with `DEGRADED_RENDERER=1` opens the Selection and Tear Planner scenes with the lab's chrome, refuses WebGPU's adapter and WebGL 2, and requires the lab's notice to name `adapter-unavailable`. Its served fault `browser-refusal-unread`, where the hook ignores every Surface, must fail that check on both scenes.

Until 2026-12-19 only `/gpu` Surfaces registered. In Chrome with `--disable-gpu`, the six three.js demos whose renderer could not start showed no notice (M2, Chrome 159). `gate:no-gpu` opens every public demo in that Chrome and requires the notice, or the demo's own explanation. Its served fault `canvas-refusal-unregistered` must fail Plume, Marble Hand and Knobs, which capture with no Surface or mount theirs only on a drawn canvas.

