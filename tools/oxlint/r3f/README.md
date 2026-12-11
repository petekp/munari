# r3f lint rules

Custom oxlint rules for how Munari code calls into
`@react-three/fiber`, loaded from `.oxlintrc.json` (`jsPlugins` →
`./tools/oxlint/r3f/index.ts`). `npm run lint` runs with `--deny-warnings`, so
every enabled rule is an error. The plugin's own source is in `ignorePatterns`
and is typechecked by `tools/tsconfig.json`.

Each rule is enabled in an `overrides` entry. `no-global-invalidate` checks
`packages/**` only. `require-delta-cap` checks `packages/**`, `apps/lab/**`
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
- **`require-delta-cap`**: a read of a `useFrame` callback's delta parameter
  anywhere except as a direct argument of `Math.min(delta, cap)`, where `cap`
  is greater than 0 and at most 1/30 s. On a demand canvas the first frame after
  an idle gap carries the whole gap as delta, and a canvas on
  `frameloop="always"` gets one after a tab switch (decisions.md #87). Write
  `const dt = Math.min(delta, 1 / 30)` and use `dt`, including in what you pass
  to a helper: a cap inside the helper is invisible here. The rule also accepts
  `frameStepMs(delta * 1000, resumesFromIdle)` imported from `@munari/core`,
  which caps only the first frame after an idle gap (decisions.md #114). The cap is a number,
  an arithmetic expression of numbers, or a `const` declared in the same file;
  an imported or `let` cap is rejected, because the rule cannot read its value.
  The rule follows `useFrame` imported by name, under an alias, through a
  namespace import, or destructured from one. It checks a callback written
  inline or declared in the same file as a function, a `const` function, or
  a `useCallback` of either, and skips a TypeScript `this` parameter. A
  callback it cannot see, such as one imported from another module, one whose
  delta is a rest or destructured parameter, or a `function` that reads
  `arguments`, is rejected. A `useFrame` re-exported through a local module is
  not followed.
