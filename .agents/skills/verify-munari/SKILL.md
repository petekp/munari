---
name: verify-munari
description: "Run Munari's Tier 1 formal verification checks against the real TypeScript code — capture transition callback boundaries, exhaustive landing-admission subset oracle, rasterized capture controlled-await schedule explorer, and WebGPU resource-lifetime checking substitute. Use when editing captureTransition.ts, captureTransitionEffect.ts, landing.ts, rasterizedSource.ts, domTextureSource.ts, host.ts (freeAfterFrame/deferDispose), gpuRetire.ts, surfaceMaterialSlot.ts, surfaceSlots.ts, surfaceUpload.ts, webgpuDraws.ts, or when deciding how to formally verify a new Munari protocol."
---

# Verify Munari

Repo-local maintainer skill for verifying Munari's highest-risk contracts without model drift. This folder lives beside `.agents/skills/munari/` (which ships inside `@petepetrash/munari`); keep maintainer checks here so they never leak into published packages or consumer docs.

## Sync commit

- **Base commit:** `7aa8b220f1aad3e2d8b32ae996f5d8f81cd75c00` (plus the Tier 1 capture-transition and GPU-retirement PRs).
- Move the sync commit forward only after checking every covered file modified since that commit and confirming the corresponding check still matches the real implementation and decision entries.

## When to run

Run the checks below whenever a change touches any listed file or function, adds a new flag/`await`/timer/callback boundary/owner/receipt, or modifies an owning decision entry:

| Check | Covered files & functions | Run when changing... |
| --- | --- | --- |
| Capture transition callback-boundary explorer | `packages/react/src/primitives/captureTransition.ts` (`createCaptureTransition`, `settle`, `armLimit`), `packages/react/src/primitives/captureTransitionEffect.ts` (`createCaptureTransitionRunner`, `admit`, `read`, `presented`, `cancel`, `dispose`) | queue draining, `flushSync`, `accept`/`copy`/`after`/`effect.finish` callbacks, cover-draw proof, or either 1 s timeout (`decisions.md #25`, `#77`) |
| Landing admission exhaustive oracle | `packages/core/src/transfer/landing.ts` (`landingWithheld`, `landingGroupUnready`, `blocks`, `overlaps`) | stacking/blocking rules, group propagation, backdrop reads, or `LANDING_WAIT_MS` (`decisions.md #111`) |
| Rasterized capture schedule explorer | `packages/core/src/paint/rasterizedSource.ts` (`createRasterizedSource`, `start`, `run`, `request`, `setPad`, `dispose`), `packages/core/src/paint/domTextureSource.ts` (`createCaptureCanvas`, `contextlost`/`contextrestored`, `firstValidRead`) | async capture flags, `await` points, pacing gaps, inline clock callbacks, pad rejection, context loss/restore, or image `release` (`decisions.md #21`, `#62`, `#66`) |
| GPU resource-lifetime substitute & explorer | `packages/react/src/gpu/gpuRetire.ts` (`beginGpuFrame`, `endGpuFrame`, `retireGpuResource`, `flushGpuRetirements`), `tools/oxlint/gpu-retire/` (`gpu-retire/no-direct-gpu-destroy`), `packages/react/src/gpu/gpuTestDoubles.ts` (`stubRenderer`), `packages/react/src/gpu/host.ts` (`freeAfterFrame`, `deferDispose`, `beginRenderFrame`, `frameSubmitted`, `endRenderFrame`), `packages/react/src/gpu/surfaceMaterialSlot.ts` (`selectSurfaceMaterial`, `waitForReplacement`), `packages/react/src/gpu/surfaceSlots.ts` (`updateSurfaceMaterial`, `releaseSurfaceMaterial`, `clearSurfaceGpuSlots`), `packages/react/src/gpu/surfaceUpload.ts` (`presentMaterial`), `packages/react/src/gpu/webgpuDraws.ts` (`encodeDrawItem`) | buffer/texture/bind-group creation, retirement, disposal, material swaps, pool/ring growth, mid-frame `onFrame` mutations, or abandoned frames |

## One-command rerun

```sh
npm test -- packages/react/src/primitives/captureTransition.test.ts packages/react/src/primitives/captureTransitionEffect.test.ts packages/react/src/primitives/captureTransitionEffectExplorer.test.ts tests/conformance/transfer/landingOracle.test.ts tests/conformance/paint/rasterizedSchedule.test.ts packages/react/src/gpu/gpuResourceLifetime.test.tsx
```

For GPU lifetime checks across every `/gpu` suite (all suites using `stubRenderer()` automatically get use-after-destroy checks):

```sh
npm test -- packages/react/src/gpu/
```

## Coverage record

| Check & file | Property (plain English) | User harm prevented | Bounds & exclusions |
| --- | --- | --- | --- |
| **Capture transition** — `packages/react/src/primitives/captureTransitionEffect.test.ts` + `captureTransitionEffectExplorer.test.ts` | Every queued update runs once in FIFO order, never before a valid color-writing default-framebuffer cover draw (unless skipped/aborted/timed out/disconnected), and each accepted run receives at most one terminal call (`ready` or `abort`, and exactly one when still connected). | Dropped, reordered, or double-applied app state updates; new UI flashing before the outgoing cover draws. | Up to 2 initial updates + 1 re-entrant update across 6 callback boundaries, 7–8 injections, 5 accept modes, and both 1 s timeouts. Uses a fake capture engine (`setCaptureEngine`) and minimal `TextureUploader`; does not verify real browser pixels, WebGPU draw counters, or React scheduling beyond the real `createRoot` + `useLayoutEffect` regression case. `disconnect()` calls `dispose()`, which applies pending updates without calling `abort()`. |
| **Landing oracle** — `tests/conformance/transfer/landingOracle.test.ts` | `landingWithheld` matches the union of all declaratively feasible subsets (and that union is itself feasible), stays invariant under candidate permutation, never withholds a previously landing candidate when another becomes ready or expires, and keeps remaining ready candidates withheld after landed ones are removed. | Lower card covering an upper card's page copy for 1–4 frames, glass refracting an empty canvas, or over-withholding cards longer than required. | Exhaustive over all 69,120 full-overlap 3-candidate graphs (including 3-cycles, all partitions, backdrop flags, and `waitedMs` bounds), 2,688 asymmetric 3-candidate `cover`/`pageBox` cases, and 1,000 seeded 4-candidate cases. Pure law only; does not cover `RevealSection` multi-frame admission, `projectedCover`, or browser depth/stacking measurement (`decisions.md #111`, `#122`). |
| **Rasterized capture schedule** — `tests/conformance/paint/rasterizedSchedule.test.ts` | At most one raster runs at a time; every resolved image is released once; no receipt publishes after disposal, during context loss, with a pre-loss read, with a stale pad, or out of order; after settling while alive and restored, the latest read eventually publishes and idle time triggers zero new rasters. | Frozen/stale cards, backwards visual jumps, misaligned pixels after a pad change, leaked raster images, or runaway idle CPU burn on non-HTML-in-canvas browsers. | 54-case suspension-point × interruption matrix + 200 seeded 10-step schedules (with coverage floors for context loss mid-`rasterize` and mid-`motionSettling`, pad change mid-`rasterize`, raster errors, inline clock callbacks, and mid-`rasterize` disposal). Does not cover real snapDOM serialization, caret drawing pixels, or `html-in-canvas` compositor timing. |
| **GPU resource lifetime** — `packages/react/src/gpu/gpuRetire.ts` + `gpu-retire/no-direct-gpu-destroy` + `packages/react/src/gpu/gpuTestDoubles.ts` + `packages/react/src/gpu/gpuResourceLifetime.test.tsx` | Every buffer/texture destruction in `/gpu` routes through `retireGpuResource(device, resource)` (lint-enforced), staying alive until the outermost `endGpuFrame(device)` runs after `queue.submit()`. No device-created buffer, texture, view, or bind group is used after `.destroy()` during queue writes, pass encoding, or `queue.submit()`; mutations triggered from `onFrame` (including sibling-after-draw swaps), primitive reallocations/growth, nested frames, abandoned frames, and renderer loss flush cleanly. | Destroyed-buffer or destroyed-texture use inside an encoded pass, causing WebGPU to reject an entire frame's command buffer or leak GPU memory. | 1–2 `/gpu` Surfaces across 5 mutation kinds × 3 targets (`self`, `sibling`, `earlier-sibling`), plus mid-frame primitive tests for `surfacePlane`, `gpuGeometry`, `surfaceShadowPool`, `frameUniforms`, `edgeLightPageCuts`, `gpuDataTexture`, `videoCopy`, nested frames, and `flushGpuRetirements`. Only tracks resources created through the checking `stubRenderer()` device; does not catch real WGSL validation errors, shader binding type mismatches, or browser-driver bugs. |

## Choose the right method

Before writing a new formal check, answer one question:

> Can the real TypeScript code be run exhaustively or under controlled scheduling against an independent observable contract?

1. **Yes → test the real code directly (default).** Use an independent mathematical oracle, a controlled-promise/fake-clock schedule explorer, or a checking test double. Zero model drift beats an abstract spec.
2. **No → use TLA+ with TLC and `/statechart`.** Reserve TLA+ for multi-actor temporal protocols where real-code execution cannot economically cover interleavings (for example, future Tier 2 targets: `/gpu` demand scheduler quiescence/missed wakes, or split Three.js deferred-tail and `/gpu` sampling authority models). Put specs under `instruments/formal/<target>/`, read every counterexample and state chart with `/statechart`, replay both bug traces and passing traces against the real TypeScript code, and prove a deliberate fault in both the model and the code.

## Real bug vs. check bug

When a check fails:

1. **Read the exact counterexample step by step** against the owning decision in `docs/decisions.md` (and `docs/system-model.md`).
2. **Treat a real contract violation as a finding first.** Do not weaken an assertion, narrow the explored domain, or skip a schedule just to make the run green.
3. **Check whether the harness violated a platform or binding invariant** (for example, a stub missing a browser method like `matchMedia().addEventListener`). Only adjust the harness when the stub contradicts the documented real environment.
4. **When an intended contract changes**, update the owning `docs/decisions/*.md` entry, the code, and the check together in the same change.

## Deliberate-fault proof

A check you have never seen fail proves nothing. After adding or editing any invariant here:

1. Introduce a minimal scratch break in the real TypeScript file that violates the exact rule (for example, drop an ownership check, blocking clause, stale-pad guard, or `deferDispose` call).
2. Run the one-command rerun above and confirm the owning check fails with a readable message pointing to the break.
3. Restore the scratch break and re-run to confirm green (confirm `git diff` holds no leftover scratch edits).

## Verified deliberate faults (Tier 1)

- `captureTransitionEffect.ts`: removing `if (queue.peek() !== waiting)` must fail `captureTransitionEffect.test.ts` and `captureTransitionEffectExplorer.test.ts` (double-runs drained update `A`).
- `landing.ts`: removing the `readsBackdrop` clause in `blocks()` must fail `landingOracle.test.ts`.
- `rasterizedSource.ts`: removing `if (outset !== outsetAsked)` must fail `rasterizedSchedule.test.ts`.
- `host.ts`: making `freeAfterFrame` call `unused.dispose()` immediately must fail `gpuResourceLifetime.test.tsx`.
- `surfaceShadowPool.ts`: calling `prevBuffer.destroy()` directly instead of `retireGpuResource(device, prevBuffer)` must fail both `gpu-retire/no-direct-gpu-destroy` (`npm run lint`) and `gpuResourceLifetime.test.tsx`.
