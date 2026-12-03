# r3f lint rules

Custom oxlint rules for how the published packages call into
`@react-three/fiber`, loaded from `.oxlintrc.json` (`jsPlugins` →
`./tools/oxlint/r3f/index.ts`). `npm run lint` runs with `--deny-warnings`, so
every enabled rule is an error. The plugin's own source is in `ignorePatterns`
and is typechecked by `tools/tsconfig.json`.

The rules are enabled in an `overrides` entry for `packages/**` only. Code in
`apps/lab`, `registry/` and `instruments/` is not checked.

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
