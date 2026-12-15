# mutation-records lint rules

Custom oxlint rules for how Munari code reads `MutationObserver` records,
loaded from `.oxlintrc.json` (`jsPlugins` →
`./tools/oxlint/mutation-records/index.ts`). `npm run lint` runs with
`--deny-warnings`, so every enabled rule is an error. The plugin's own
source is in `ignorePatterns` and is typechecked by `tools/tsconfig.json`.

## The rules

- **`require-attribute-old-value`**: an observation of attributes without
  `attributeOldValue: true`, in a module that calls
  `withoutRestoredWrites`. That function (`restoredWrites.ts` in core)
  drops an attribute's records when every record's old value is the
  attribute's final value, and an input's `name` written away and back
  while the form's controls are unchanged. Without the option every old
  value is null, so an attribute the batch removed reads as restored, and
  the observer misses a real change.

  The rule checks each `.observe(target, options)` call in such a module
  whose options set `attributes: true`, `attributeFilter` or
  `attributeOldValue`. The options must be an object literal, or a `const`
  in the same file that names one, with no spread or destructuring, and
  `attributes` and `attributeOldValue` must be `true` or `false` as
  written. Otherwise the rule reports that it cannot read them. It reads
  the literal as written, so a property assigned to the object later goes
  unseen. A module counts as calling the
  function under any name it imports it as.

  The rule works per module. It assumes the records of every observer in
  a module that calls the function go through it, so call
  `withoutRestoredWrites` in the module that observes. It does not follow
  records passed to another module, or an observer created in one module
  and observed in another.
