# tsl lint rules

Custom oxlint rules for how Munari code builds three's TSL nodes, loaded from
`.oxlintrc.json` (`jsPlugins` → `./tools/oxlint/tsl/index.ts`).
`npm run lint` runs with `--deny-warnings`, so every enabled rule is an
error. The rule checks every linted file. The plugin's own source is in
`ignorePatterns` and is typechecked by `tools/tsconfig.json`.

## The rules

- **`named-uniform-array`**: a `uniformArray` call that is not chained into
  `.setName()`. Unnamed, three names the array by a number unique to each
  node, so two instances of the same material build different shaders and
  cannot share a pipeline (docs/scene-content.md). The logo's letters each
  built their own shader until their ripple array was named.

  Write `uniformArray(values, 'vec4').setName('ripples')`, with a name
  unique within the material. The rule accepts only the chained form with a
  string literal, so a name set in a later statement, or one computed per
  instance, is reported.

  The rule follows a named or namespace import of `three/tsl` and the `TSL`
  export of `three/webgpu`. It does not follow `uniformArray` passed
  through a local alias, destructured from `TSL`, wrapped in a local
  function or another module, or a `UniformArrayNode` built directly.
