# instrument-capture lint rules

Custom oxlint rules for the browser instruments, loaded from `.oxlintrc.json`
(`jsPlugins` → `./tools/oxlint/instrument-capture/index.ts`). `npm run lint` runs
with `--deny-warnings`, so every enabled rule is an error. The plugin's own source
is in `ignorePatterns` and is typechecked by `tools/tsconfig.json`.

## The rules

- **`no-clipped-screenshot-beyond-viewport`**: a `.screenshot({ clip, ... })` call
  that does not pass the literal `captureBeyondViewport: false`. Puppeteer's default
  is `true`, and a clipped capture then makes Chrome fire `document.fonts` loading and
  loadingdone events. Munari repaints every capture source on loadingdone, including
  sources set to `live: false` (decisions.md #64, platform.md #38). A gate that takes
  such a screenshot right before the step it judges can hide a stale or stalled
  picture. Add `captureBeyondViewport: false` beside `clip`. The clip must then lie
  inside the viewport. A call whose options are not an object literal is not checked.
