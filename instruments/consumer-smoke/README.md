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
- `npm run gate:consumer` (Tier 1 + Tier 2): also serves the production `<StrictMode>` bundles in headless Chrome to verify WebGPU + HTML-in-canvas lift/click/round-trip/`manual` frames (`STRICT_CAPABILITY=1`), `hydrateRoot` against SSR markup with zero recoverable errors, native degraded fallback, and `snapdom` capture fallback.

Run `npm run build` before either command so `packages/react/dist` and `packages/cli/dist` are staged.
