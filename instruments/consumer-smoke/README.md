# Consumer Smoke

Clean-room external consumer smoke harness for `@petepetrash/munari` and `@petepetrash/munari-cli`.

## What it runs

- `npm run gate:consumer:pack` (Tier 1): packs `packages/react/dist` and `packages/cli/dist` into `.tgz` tarballs, installs them into isolated temp directories with zero workspace symlinks or Vite aliases, and verifies:
  - `@petepetrash/munari/gpu` + `@petepetrash/munari-cli` (`init`, `list`, `info`, `add`, `compile`, `check`, negative compiler diagnostics)
  - TypeScript `skipLibCheck: false` with `@webgpu/types` (zero `three` installed) and `moduleResolution: "nodenext"`
  - Strict non-hoisted `pnpm` and `npm --install-strategy=nested` CLI execution
  - Three.js / `@react-three/fiber` root coexistence with `noUncheckedIndexedAccess: true`
  - Pure-Node SSR (`renderToString` without DOM globals) on both `/gpu` and `.`
  - `@petepetrash/munari/snapdom` build separation
- `npm run gate:consumer` (Tier 1 + Tier 2): also serves the production `<StrictMode>` bundles in headless Chrome to verify WebGPU + HTML-in-canvas lift/click/round-trip/`manual` frames (`STRICT_CAPABILITY=1`), `hydrateRoot` against SSR markup with zero recoverable errors, native degraded fallback, and `snapdom` capture fallback. It also opens the root Three.js and `@react-three/fiber` install: a click lifts its card into the scene, the scene must draw the card's color, a click through the scene returns the same live button element to the page, and a click at its page place lifts it again.

A negative compile case must exit 1 with its own diagnostic, and a command ended by a signal fails as such. The drift check needs `munari check` to report the drifted file `stale`, then `up-to-date` after recompiling. `CONSUMER_SMOKE_FAULT` names a deliberate fault, each of which must fail the gate: `unrelated-failure` compiles a missing file in place of each negative case, `missing-gen` deletes the generated file instead of changing it, and `root-renderer-init` makes the installed root renderer throw when it starts, which only the browser run sees. `faults.mjs` declares them. CI runs `npm run gate:fault -- consumer root-renderer-init`, which passes only when the S4 browser run fails because the button never presents in the scene, and every stage before it passes.

Run `npm run build` before either command so `packages/react/dist` and `packages/cli/dist` are staged.
