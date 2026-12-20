# @petepetrash/munari-cli

CLI and ahead-of-time TypeGPU-to-WGSL compiler for `@petepetrash/munari/gpu`.

Install as a dev dependency alongside `@petepetrash/munari`:

```sh
npm install @petepetrash/munari
npm install -D @petepetrash/munari-cli
```

`@petepetrash/munari-cli` compiles TypeGPU `*.material.ts` shaders at build time into zero-dependency `*.material.gen.ts` manifests with static WGSL and typed `DataView` uniform packers, keeping TypeGPU out of your production bundle.

## Commands

- `munari init` — create `munari.json` configuring where copied materials and registry helpers live.
- `munari list [--json]` — list the 14 GPU material presets (`flight-card`, `fisheye-lens`, `foil`, `vignette`, `bleed-glow`, `tilt-shadow`, `glass-refract`, `lacquer-ltc`, `finish-opaque`, `finish-layered`, `finish-transmissive`, `veil-band`, `selection-bead`, `suck-copy`) and registry tools (`finishes`, `behaviors`, `glass`, `focus-orbit`).
- `munari add <names...> [--dir <path>] [--no-source]` — copy owned `*.material.ts` + compiled `*.material.gen.ts` (or compiled manifests only with `--no-source`) into your project.
- `munari compile [files...]` — compile TypeGPU `*.material.ts` sources into standalone `*.material.gen.ts` manifests and verify every uniform packer byte-for-byte against `typed-binary`.
- `munari check [files...] [--deep]` — fast content-hash check (`check`) or full WGSL/uniform bytecode re-verification (`check --deep`). Both fail a material that reads `surfaceLayout.$.tex` other than through `sampleSurface` or a sample whose coordinate is `surfaceTextureUv(uv)`.
- `munari info [--json]` — inspect compiler ABI, configured paths, and local `*.material.ts` status.

With no file arguments, `compile` and `check` search the current folder and its subfolders for `*.material.ts`, as `info` always does. The search always skips `node_modules`. In a Git work tree it also skips what Git ignores. Outside one, or without Git, it skips `dist` and `.git`. A file you name is used even if Git ignores it.

Under strict non-hoisted package managers (`pnpm`), `munari compile` and `munari check --deep` resolve `typegpu` from the CLI automatically; if you edit `*.material.ts` files in TypeScript, either install `typegpu` as a dev dependency for IDE typechecking or add manifests with `--no-source`.

## Authoring helpers

- `@petepetrash/munari-cli/author` — `defineManifestMaterial`, `defineGpuMaterial`, `composeShades`, `surfaceLayout`, `backdropLayout`, `createMaterialUniformLayout`, `createLtcMaterialLayout`, `sampleSurfaceLinear`, `surfaceRadiusMask`, `surfaceCornerMask`, `applyCornerMask`, `srgbEotf`, `srgbOetf`, and LTC softbox helpers.
- `@petepetrash/munari-cli/finish-author` — shared TypeGPU PBR finish lighting (`finishNeutralToneMap`, studio environment, LTC softbox, and DOM composite helpers).
