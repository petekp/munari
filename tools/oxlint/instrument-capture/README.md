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
- **`no-held-browser-promise-across-await`**: a browser-call promise kept in a
  variable while another `await` runs before the variable is awaited or handled.
  Browser calls are `evaluate`, `evaluateHandle`, `evaluateOnNewDocument`, `$eval`,
  `$$eval`, `goto`, `reload`, `goBack`, `goForward`, `click`, `screenshot`, any
  `waitFor*`, and `send` on a receiver named like a CDP session. If a step in
  between throws, the gate's `finally` closes the browser, the held promise rejects
  with `TargetCloseError`, nothing handles it, and node exits on the rejection
  before the step's own error reaches the log. lab-interactions (7e7bf0f2),
  restore-flash (0c4ac4fd) and marble-hand (e25d9ea0) each lost their real error
  this way. Await the promise together with the later steps, as in
  `await Promise.all([held, step])`, or attach `.catch` (or a two-argument
  `.then`) before the next await, or start the work in an awaited `evaluate` and
  read its result in a later one. Returning the promise, passing it to
  `Promise.all` or `Promise.race`, and starting two promises with no await
  between them are all accepted. The rule reads one block at a time: a promise
  stored in a property, returned from a helper that is not awaited at once, or
  started as a bare statement is not checked.
- **`no-floating-browser-promise`**: a browser call from the list above used as a
  statement, with or without `void`, that is neither awaited nor ended with
  `.catch(...)` or a two-argument `.then`. It has the same fault as the held
  promise: closing the browser rejects it, and node exits on the rejection before
  the real error is logged. Add `await`, or end the chain with `.catch`.
- **`no-raw-screencast`**: a call whose first argument is the string literal
  `'Page.startScreencast'`, in any file not listed in the rule's `RAW_SCREENCAST_ALLOWED`
  map (repo-relative path to reason). A raw screencast does not prove every page frame
  was recorded and times images by screencast timestamps. Record through
  `instruments/recordPageFrames.mjs` or `handoff-fidelity/recorders.mjs`. The map holds the
  verified recorder, three probes with capture options the recorder lacks, and five local
  probes not yet moved to the recorder. Only the literal first argument is checked, so a
  method name held in a variable is not.
- **`no-frame-count-capture`**: a canvas read keyed only to a frame count. A
  SurfaceCanvas draws an object with nothing while its pipelines build
  (decisions.md #81), so a read a fixed number of frames after a change can see
  an incomplete draw. gate:glass-effects read a transparent canvas in 6 of 8 runs
  this way (e0173831). The rule reports two shapes. The first is a comparison of a
  name ending in `frames` that gates a function, or a module's top level, which
  reads the canvas (`readCanvasRect`, `snapshotCanvas`, `readPixels`,
  `getImageData`, `toDataURL`, `toBlob`) itself or in a callback passed inline,
  with no `isCompleteDraw` or `drawUntilComplete` call in the reading function,
  in a function between it and the gate, or in a `waitFor*` predicate that one
  of them awaits. A helper declared inside the function runs when it is called,
  so its reads and calls count only for its own gates. The second is a
  `waitFor*` predicate that compares such a name with an earlier count plus a
  number or a `const` number, as in `frames > start + 2`, or the frames since an
  earlier count with one, as in `frames - start > 2`. Skip
  draws for which `isCompleteDraw(renderer)` from `instruments/completeDraw.ts`
  returns false, or draw with its `drawUntilComplete` and read right after. Count
  only complete draws and name the counter for them, as in `completeDraws`. The
  rule matches names, not types. It does not check singular names such as
  `firstFrame`, which are indexes, nor absolute thresholds such as
  `frames >= 120`, nor reads timed by sleeps, chained `requestAnimationFrame`
  calls or code built inside template strings.
