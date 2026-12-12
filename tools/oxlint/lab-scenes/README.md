# lab-scenes lint rules

Custom oxlint rules for how Munari lab scenes and registry behaviors measure
their space, loaded from `.oxlintrc.json` (`jsPlugins` →
`./tools/oxlint/lab-scenes/index.ts`). `npm run lint` runs with
`--deny-warnings`, so every enabled rule is an error. The rule checks
`apps/lab/src/scenes/**` and `registry/**` through an `overrides` entry. The
plugin's own source is in `ignorePatterns` and is typechecked by
`tools/tsconfig.json`.

## The rules

- **`no-r3f-size-offset`**: a read of `left` or `top` from R3F's `size`.
  R3F measures the canvas's left and top only on a resize or a scroll, so a
  canvas moved any other way, such as by a transform or a layout shift, places
  a scene from a stale rect (decisions.md #121). The rule rejects `.left` and
  `.top`, as a member or destructured, on `<any>.size` (`state.size`,
  `useThree().size`, a `useThree((s) => s.size.left)` selector) and on a
  variable bound from `useThree((s) => s.size)` or `const { size } =
  useThree()`. `width` and `height` are accepted. Read
  `getCanvasViewport(canvasId)` in a `useCanvasFrame` callback instead, as
  the Genie, Gallery and logo cameras do.
- **`no-window-size`**: a read of the window's size. A canvas need not cover
  the window, so a size or a centre taken from the window puts a scene's
  content off its canvas by the canvas's offset (decisions.md #121). The rule
  rejects:
  - `window.innerWidth` and `window.innerHeight`, also through
    `globalThis` and `self`, with a computed key or an optional chain;
  - the bare globals `innerWidth` and `innerHeight`;
  - `const { innerWidth } = window`, also through `globalThis` and `self`,
    and the same pattern in an assignment;
  - `document.documentElement.clientWidth` and `.clientHeight`, also
    destructured from `document.documentElement`.

  A bare `innerWidth` counts only when no declaration in the file binds it.
  A local variable, a parameter, an object key, a type member and another
  object's `.innerWidth` are accepted.

  Use `getCanvasViewport(canvasId)` on either binding, or the rect of the
  element the size belongs to. Code outside the canvas tree keeps client coordinates and converts them
  inside it. A need that is the window's own size, such as a
  window-sized overlay, takes `// oxlint-disable-next-line lab-scenes/no-window-size`
  with the reason on the line above.
