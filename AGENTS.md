# munari — working rules

Munari draws retained HTML with shaders, in Three.js scenes or directly in
WebGPU. It captures the HTML with Chrome's HTML-in-canvas or with snapDOM. The DOM owns content and interaction; the binding
coordinates which renderer displays it. A handoff must preserve the original
content, its input state, and the evidence for each displayed frame.

## Start with the task

Apply the [product principles](docs/product.md) before changing the API,
a demo, setup guidance or a public claim. Name the existing HTML task,
why it needs Munari and what stays with the app. Use the
[review questions](docs/product.md#review-before-merging-or-announcing)
to decide whether the change belongs. Keep authored animation in the app.

Confirm the checkout, branch, and dirty files. Preserve unrelated work. Use
the [task-to-owner guide](docs/agent-workflow.md) to find the public control,
canonical example, and smallest decisive check. Read the
[system model](docs/system-model.md) when ownership or evidence is unclear;
[CONTEXT.md](CONTEXT.md) is the shared glossary.

Current APIs come from the published entries and their types. The README is
the usage guide; numbered decisions state the current constraints.
Superseded proposals and completed plans are available in Git history.
Do not infer runtime features or authority from a plan.

Do not use, install, or run Smithers. No new orchestrator is a prerequisite
for working in this repo.

## Engineering standard

Every change serves the long-term soundness of Munari, not the fastest green
check. Before editing — and again before committing — test the design against
four bars:

- **Fix the owning seam, not the symptom.** Trace every bug back to the broken
  invariant that allowed it. When a demo duplicates a control to keep
  input working, fix the handoff or mapping in the library. Keep the
  demo's gesture, timing and visual choices in application code.
- **Make contracts uniform, never mode-switched.** Equivalent inputs must
  behave equivalently. Reject hidden sniffing on incidental input (such as
  whether an option was explicitly passed or omitted) and reject one-demo
  escape hatches added to public APIs.
- **Sweep siblings for the same class of fault.** Whenever a fix exposes a
  broken invariant, inspect every sibling path and consumer (`html-in-canvas`
  and `snapdom`, `exclusive` and non-exclusive, sibling scenes and renderers)
  before calling the task done.
- **Surface the durable trade-off early.** When the principled fix is larger
  than a tactical stopgap, stop and put the trade-off to the owner rather than
  shipping the shortcut. Every fix names the causal chain, the alternatives
  rejected, and a mechanical check that fails on a deliberate fault.

## Shape

- `packages/core` (`@munari/core`) — the kernel: holds and handoffs,
  provenance, arbitration, pure laws. **Zero runtime dependencies**,
  never published independently. The DOM stays the retained model —
  core coordinates, it does not own content.
- `packages/react` (`@petepetrash/munari`) — the published library, with
  two bindings. The root entry draws through Three.js, with `three` +
  `@react-three/fiber` as **peer** dependencies, and stays specific to
  Three.js. The `/gpu` entry draws with WebGPU directly and needs neither
  (decisions.md #1, #84).
- `packages/cli` (`@petepetrash/munari-cli`) — the second published
  package: the `munari` registry CLI and the ahead-of-time compiler for
  `/gpu` Material Manifests.
- `registry/` — copyable behaviors (shadcn model; `packages/cli` ships
  copies of the cataloged ones): tuned constants and perceptual-floor tests travel with the code.
- `apps/lab` — a consumer. Imports **only** the published entries
  `@petepetrash/munari` (curated), `@petepetrash/munari/advanced`
  (the whole kernel and the lower-level renderer APIs), `@petepetrash/munari/gpu`,
  `@petepetrash/munari/snapdom`, `@petepetrash/munari/style.css` and
  `@petepetrash/munari-cli/author`, exactly as an outside
  project would. Never import a private module from the lab. When a
  scene needs an unexported capability, apply the [product criteria](docs/product.md#decide-what-to-ship)
  before adding it to a public entry.
- `instruments/` — browser probes and CI gates, committed and
  reviewed like kernel code. A measurement that exists only as prose
  has to be re-derived by whoever needs it next, so every probe is a
  runnable script.
- `tools/oxlint/` — the local lint plugins, one folder each, that
  `npm run lint` enforces as hard errors.

`tests/boundary.test.ts` enforces the import seams above. An area with its own
rules keeps them in its README; `docs/README.md` indexes what is canon.

## Performance and weight

Munari brings new visuals to the web, and they have to cost what a
built-in browser feature costs. A page must pay only for the effects it
uses, and an end user must never see a frame stall, a blank card or a
layout shift while something loads. Every change is judged on this as well as on behavior.

- A change that adds code to a published entry runs `npm run build`, then
  `npm run gate:payload`, and states the gzip delta. A growth over the
  gate's allowance needs a `payload-growth:` line in the commit message
  with the measured reason (`instruments/payload/README.md`). A ceiling in
  `instruments/payload/budgets.json` may rise for a measured reason; a rise
  of more than 10 KB needs the owner's yes.
- A change to rendering states its frame cost and its first-frame cost,
  measured with a probe in `instruments/` (`instruments/probes.md` says
  what each one measures). Where no probe measures the cost, add one
  rather than estimate it. Say what the measurement leaves out.
- Code that only some pages need, such as a finish layer, a light type or
  a capture engine, sits behind a dynamic `import()`, not a static import
  from a path every page runs. Large data ships as binary, not as
  JavaScript literals.
- Keep exports tree-shakeable: named exports, no work at module scope, and
  `sideEffects` limited to CSS. A registry module exports each preset or
  value under its own name, so an app that imports one drops the rest.
- Never block a frame. Pipelines, bakes and uploads build asynchronously,
  before or beside the frame that needs them, while the page presentation
  covers the wait.
- Add no dependency by default. A new runtime or peer dependency names the
  requirement no existing code meets, its measured gzip cost, and the
  alternatives considered.
- Look for savings in the code you touch. When you find dead weight, a
  blocking build or an avoidable re-render, fix it within the task's scope,
  or report it as a finding with its measured cost.

## Conformance

The retention rules here apply to unit tests, compile-only examples, and browser
checks. Test count and coverage percentage are not retention goals.

`tests/conformance/` checks the kernel's supported behavior, grouped by
**mapping → paint → pointer → transfer → chrome → physics**. Each retained
case must name a material behavior and detect a credible failure of it.
Read the implementation and its consumers before accepting the test's claim.
Existing assertions, comments, and historical numbers do not justify themselves.

Keep fast tests for pure laws and tests that exercise real integration boundaries.
Expected results must follow from the intended behavior or an independent
measurement, rather than a second copy of the implementation. A public contract
change updates its owning checks and decision entry. Removing redundant or
vacuous assertions does not change that contract. See the conformance README
for the layer map and decision #2 for the authority of these checks.

Remove checks of retired behavior, self-comparisons, incidental source spellings,
and unused reference implementations. Test static ownership boundaries and actual
vendored-file identity directly, because their structure is the contract.

## Where tests live

- **core** → `tests/conformance/<layer>/`. Never beside the module — a
  test placed in `packages/core/src` fails the boundary test, and the
  fix is to move the test, not widen the allowlist.
- **react** → beside the module (`foo.ts` + `foo.test.ts`).
- **lab scenes** → beside the module, inside that scene's folder under
  `apps/lab/src/scenes/`.
- **registry** → `tests/registry/`, the byte-welds that keep vendorable
  copies identical to the lab reference. A welded file changes in both
  places in the same commit, or the weld test fails.
- **instruments** → beside a shared measurement helper. These tests verify
  the measurement itself with known good and deliberately faulty input;
  browser runners verify the library and the real capture path.

`tests/surfaceTypes.tsx` is the odd one: a compile-only API check, run
by no test runner, wired invisibly through the root tsconfig include.

## Comments are load-bearing

- A module opens with a `//` preamble: the thing named in a noun
  phrase with an em-dash gloss, then the law, then the fault that
  produced it — dated, with the measured numbers — then the ownership
  split. The preamble sits above the imports.
- Constants carry *why this number*, citing `decisions.md #N` or
  `platform.md #N`. A number nobody can cite gets approximated by the
  next reader.
- The comment budget goes to the exact shape of bug this kernel is
  prone to: invisible in review, expensive to notice, found only by
  debugging. Never narrate location, mechanics the code already shows,
  or the change you just made.
- Long files use `// ── section name ─────` rules.
- Any non-const `as` assertion needs a `SAFETY:` comment saying why it
  holds (lint-enforced).
- Test comments state the behavior and the limits of the evidence. A changed
  browser tolerance needs new measurement and a decision entry; an existing
  comment is not permission to weaken an assertion until it passes.

## Naming

- PascalCase for React components, camelCase for TS modules,
  kebab-case for directories in `tools/`, `instruments/`, `registry/`.
- A lab scene is a folder under `apps/lab/src/scenes/` holding
  `SceneName.tsx` (the entry), `sceneName.css`, and prefixed modules
  whose suffix says their kind: `*Law.ts` pure laws, `*Nodes.ts` TSL
  node materials, `*Tweaks.tsx` tuning panels, `*Tuning.ts` tuned value bags,
  plain mechanism nouns otherwise. Prefixes stay on filenames
  inside the folder so every module name is unique repo-wide.
- "Knobs" is the name of a scene. Tuned value bags are `*Tuning`.

## Current contracts (docs/decisions.md)

Revising a contract requires evidence and matching changes to its owning tests
and decision entry. The ledger states the current constraints, and Git history
keeps how they changed. It does not replace the public types.

- **Premultiplied alpha, library-wide** (decisions.md #5): every
  DOM-sourced texture uploads premultiplied and samples in the page's
  sRGB encoding, and every material consuming one blends premultiplied.
- **Perceptual floors are named peers of the theorems:** a mechanism
  isn't shipped until a budget pinned to real hand speeds says a human
  can see and feel it.
- **Browser evidence beats reasoning.** Numbers from a probe outrank
  any argument, including the ones in these documents. What the
  platform actually does, and how it was measured, is `docs/platform.md`;
  what that obliges anyone authoring content for a Surface is
  `docs/authoring.md` (content root sizes itself, no opacity/transform on
  that root, no `mask-image` in the subtree, hover/active twins).

## Rules and what enforces them

These mistakes happened more than once. When one gets past its check, or a
new one repeats, fix it at the highest level that works: a design that rules
it out, then a type or lint rule, then a test, then a line here.
`tests/docsIntegrity.test.ts` fails when an enforcer named here is gone.

| Rule | Enforced by |
| --- | --- |
| A new capability or public claim meets the [product review](docs/product.md#review-before-merging-or-announcing) | Review |
| Import only across the seams under Shape | `tests/boundary.test.ts` |
| A probe's source patch matches text and names that exist | `instruments/sourcePatches.test.ts` |
| A check proves it can fail, and CI runs its faults or a reason says why not | `instruments/ci/wiring.test.ts` |
| A probe waits for an event, not a fixed time | `fixed-wait/no-new-fixed-wait` |
| A browser check starts Vite with file watching off | `eslint/no-restricted-imports` |
| A type assertion says why it holds | `anti-slop/require-safety-comment-for-type-assertion` |
| A component does not write a ref while it renders | `react-render/no-ref-write` |
| A lab scene measures its own space, not the window | `lab-scenes/no-window-size` |
| A registry copy matches its lab reference | `tests/registry/` |
| A page downloads only the code it uses | `gate:payload` |
| Unused files are deleted | `knip` |
| Unused exports and dependencies are deleted | Review |
| Links, npm scripts and version numbers in docs are current | `tests/docsIntegrity.test.ts` |
| Code the packages load on demand goes through `lazyModule`, which tries a failed download again | `lazy-import/no-bare-import` |
| A caller of `lazyModule` asks again after a failure | Review |
| A shader that draws a card has no loop | `shader-loops/no-fragment-loop` |
| Code that follows a press also ends it when the browser sends no release | `press-owner/no-hand-followed-press` in the lab and `registry/`, Review in `packages/` |
| GPU buffers and textures in `/gpu` retire after the open frame submits | `gpu-retire/no-direct-gpu-destroy` |
| `:hover`, `:active` and `:focus-visible` styles have their capture twins | Review |

## Verifying changes

`npm test` (vitest), `npm run typecheck` (four tsc programs: root,
`apps/lab`, `registry`, `tools`), and `npm run lint` (oxlint with the
local rules — [their guide](tools/oxlint/README.md) says what each one rejects
and what to write instead). `package.json` owns the available commands;
the workflows in `.github/workflows/` own CI membership;
`instruments/probes.md` lists each browser check, and the opening comment of its
runner, or its folder's README, owns its purpose and limits. Use the operating guide to select
the relevant gate, then run the required broader checks. Keep GPU gates
serial. Use `STRICT_CAPABILITY=1` when claiming the enhanced path passed,
and verify the no-flag native path separately. A zero-exit skip is not a pass.

Check that the runner discovered the intended cases. A passing measurement
needs valid setup, actual observations, and an assertion that detects the
claimed failure. Use deliberate faults for visual thresholds and capture
coverage. Missing frames or unavailable capability leave a path unverified.
State measurements do not prove pixels, and pixels do not prove input delivery.
Treat local diagnostic probes separately from automated acceptance checks.

For documentation-only changes, validate links, exported names, status
labels, and affected examples; unrelated GPU runs add no evidence. Keep
observed facts separate from intended behavior and unbuilt plans. Retain a
new lesson in its owning test, rule, recipe, or decision, rather than in a
second reference document.

`npm run build` produces the publishable package under
`packages/react/dist` — the kernel bundled in, `three`/`@react-three/fiber`/
`react` left external as peers — and `packages/cli/dist` beside it.
Pushing a `v<version>` tag runs `.github/workflows/release.yml`, which
publishes both with provenance through npm trusted publishing. The workspace package itself stays `private`, so the source
tree can keep pointing `exports` at `src/` (which is what lets the lab
consume both entries with no alias, and what makes a missing export fail
the build) while a stray publish at the root can't ship raw source.

## Traps

- The published names are `@petepetrash/munari`, which lives in
  `packages/react`, and `@petepetrash/munari-cli`, in `packages/cli`;
  the `@munari/*` scope is internal and private.
  `npm run build -w @petepetrash/munari` builds `packages/react`.
- `registry/` is not a workspace — it typechecks through its own
  tsconfig (a deliberately different dialect; its comment says why).
- `.claude/` is gitignored: nothing placed there reaches another
  clone. Tracked agent guidance is this file, the per-area READMEs, and the
  skills in `.agents/skills/munari/` and `packages/cli/`, which ship with the packages.
