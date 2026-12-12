# r3f lint rules

Custom oxlint rules for how Munari code calls into
`@react-three/fiber`, loaded from `.oxlintrc.json` (`jsPlugins` →
`./tools/oxlint/r3f/index.ts`). `npm run lint` runs with `--deny-warnings`, so
every enabled rule is an error. The plugin's own source is in `ignorePatterns`
and is typechecked by `tools/tsconfig.json`.

Each rule is enabled in an `overrides` entry. `no-global-invalidate` checks
`packages/**` only. `require-frame-step` checks `packages/**`, `apps/lab/**`
and `registry/**`. Neither checks `instruments/`: a probe fixture shows no
motion to a user, and a probe may need the raw frame delta to measure timing.

## The rules

- **`no-global-invalidate`**: the module-level `invalidate` from
  `@react-three/fiber`, whether imported by name (`import { invalidate }`,
  `import { invalidate as x }`), re-exported (`export { invalidate } from`), or
  reached through a namespace import (`fiber.invalidate`, `fiber["invalidate"]`,
  `const { invalidate } = fiber`). In R3F 9.8.1 it walks every root and reads
  `state.gl.xr` without a guard, so it throws on a root that has been created
  but not configured yet (found by the idle-demand probe on 12-02; decisions.md
  #87). Call `state.invalidate()` on the root's own state, or select it with
  `useThree((s) => s.invalidate)`. Type-only imports are accepted. Dynamic
  `import()` and `require` of the module are not checked.
- **`require-frame-step`**: any read of a `useFrame` callback's delta
  parameter. R3F's delta carries the whole idle gap on the first frame after a
  pause, and a canvas on `frameloop="always"` gets one after a tab switch.
  Capping it at 1/30 s on every frame ran motion in slow motion below 30 frames
  a second. Call `useCanvasFrame` from `@petepetrash/munari` instead: its delta
  is the canvas frame step, up to 0.1 s and at most 1/30 s after an idle gap
  (decisions.md #114). `useCanvasFrame` itself is the one reader of R3F's
  delta, under a disable directive. The rule follows `useFrame` imported by
  name, under an alias, through a namespace import, or destructured from one.
  It checks a callback written inline or declared in the same file as a
  function, a `const` function, or a `useCallback` of either, and skips a
  TypeScript `this` parameter. A callback it cannot see, such as one imported
  from another module, one whose delta is a rest or destructured parameter, or
  a `function` that reads `arguments`, is rejected. A `useFrame` re-exported
  through a local module is not followed.
