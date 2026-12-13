# Loading: rejected alternatives

Alternatives [the Loading spec](loading-spec.md) considered and rejected.

- **Suspense.** A fallback unmounts the content that has to stay mounted,
  laid out, and painted to prepare.
- **A library-owned cover or fade.** Covering is app policy, and it touches
  authoring rules: no opacity or transform on a content root.
- **Library iframe messaging.** The shell and its origin checks are the app's.
- **A name with "ready".** Readiness, `CaptureStatus`, and the proposed
  renderer status already use it for three different facts.
- **A per-canvas "complete" signal.** It misses `DegradedKnobs` and every
  renderer an app creates itself.
- **A latched `shown` field on `SurfaceStatus` or a per-Surface `onShown`.**
  Beside the live `presentation`, it reads as live state, and no requirement
  needs it.
- **A module-scope handle or a document-global boundary.** It completes once
  per document, so later client-side routes report nothing.
- **"Out of view is not owed", a production frustum test, or forcing
  `frustumCulled` off.** The first reveals before a fly-in. The second adds
  per-frame work to make a guess. The third fights the reconciler.
- **A document-wide font gate.** It would block an app's fallback during any
  font load anywhere on the page.
- **`texture.onUpdate` as capture evidence.** Three fires it during warm-ups
  and offscreen bakes. Consumers that draw only after `captured` would
  deadlock.
- **A wall-clock timeout, or a timeout that becomes an error.** It downgrades
  background loads and breaks the plan's rule.
