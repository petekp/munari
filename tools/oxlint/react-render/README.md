# react-render lint rules

Custom oxlint rules for what a React component or hook may do while it
renders, loaded from `.oxlintrc.json` (`jsPlugins` →
`./tools/oxlint/react-render/index.ts`). `npm run lint` runs with
`--deny-warnings`, so every enabled rule is an error. The plugin's own source
is in `ignorePatterns` and is typechecked by `tools/tsconfig.json`. The rule is
enabled for the whole repository.

## The rules

- **`no-ref-write`**: a write to a ref's `current`, or through it, in the body
  of a component or hook. React may render a component twice, or render it
  and throw the render away, and the ref then keeps a value from a render the
  page never showed. A frame callback or an event handler that reads the ref
  acts on that value.

  A function counts as a component when its name starts with a capital letter,
  or when it is passed to `memo` or `forwardRef`. It counts as a hook when its
  name starts with `use`. The rule also checks functions that run during that
  render: an immediately called function, a callback of an array method such
  as `map` or `forEach`, the function passed to `useMemo` or `useState`, the
  reducer and initializer of `useReducer`, and the snapshot functions of
  `useSyncExternalStore`. Effects, event handlers, frame callbacks and the
  `subscribe` argument of `useSyncExternalStore` run later and are not
  checked.

  A ref is a value held in a `const` initialized from `useRef`, `createRef` or
  any other `use…` hook; a parameter of the component or hook, or a property
  of one; or any name or property that is `ref` or ends in `Ref`. Assignment,
  compound assignment (`+=`, `??=`), `++` and `--` count as writes, and so does
  a write to a property under `current`, such as `ref.current.width = w`.

  One write is allowed: lazy initialization, which assigns `current` once and
  gives every later render the same value. Write it as
  `if (ref.current == null) ref.current = …` (or `=== null`, `=== undefined`,
  with the operands in either order, the body in a block or not, and no
  `else`), or as `ref.current ??= …`. A guard such as `!ref.current` is
  rejected, because a ref that holds `0`, `''` or `false` would be written on
  every render.

  To fix a write, mirror a prop or state value with a `useLatest(value)` hook,
  which writes the ref in `useInsertionEffect` once React commits the render.
  The package keeps its copy in `packages/react/src/primitives/useLatest.ts`
  and the lab its own in `apps/lab/src/lib/useLatest.ts`. Move other writes into an effect, a layout
  effect, an event handler or a frame callback. Publish an imperative handle
  with `useImperativeHandle`.

  The rule does not follow a ref through an alias (`const r = ref; r.current =
  v`) or through a helper function, and it does not catch a mutator method
  such as `ref.current.push(v)`. It does not check writes to objects that are
  not refs, such as `node.value = texture` on a shader node created once.
