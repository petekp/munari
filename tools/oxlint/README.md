# Lint rules

These folders are oxlint plugins for this repository. `.oxlintrc.json` loads each one (`jsPlugins`), and turns its rules on, for the whole repository or for the paths in `overrides`. `npm run lint` runs with `--deny-warnings`, so every rule that is on is an error. The plugins do not lint themselves. `tools/tsconfig.json` typechecks the TypeScript ones, whose imports spell out `.ts` because oxlint loads them unbundled.

When a rule fires, fix the cause. Do not suppress it or add a cast to quiet it.

## anti-slop

These rules reject code that hides type information. Prefer, in order: inference, `as const`, `satisfies`, a named type, and parsing outside input once, where it enters the program.

| Rule | Rejects | Write instead |
| --- | --- | --- |
| `no-chained-type-assertions` | `x as A as B` | The precise type, or a parse |
| `no-conditional-empty-object-spread` | `{ ...(cond ? {} : value) }` | Add the property in its own statement |
| `no-known-value-widening` | A known value typed `unknown`, `object` or an open dictionary | Inference, `satisfies` or a named type. An empty `{}` that starts a dictionary is allowed |
| `no-module-mocking` | `vi.mock`, `jest.mock` and their variants, in tests too | Pass the dependency in |
| `no-object-parameters` | A parameter typed `object` | A named type |
| `no-reflect-apply`, `no-reflect-get` | `Reflect.apply`, `Reflect.get` | A typed call or property |
| `no-runtime-typeof` | Every `typeof` expression | Parse the input, then branch on the result |
| `no-unknown-parameters` | A parameter that resolves to `unknown`, unless it is named `cause` | A named type |
| `no-unknown-returns` | A return type that resolves to `unknown` or `Promise<unknown>` | Parse before returning |
| `no-unknown-type-aliases` | An alias that resolves to `unknown` | The parsed type |
| `no-unsafe-dictionary-type` | A dictionary of `unknown`, `any`, `object` or `{}` | A named value type |
| `no-widen-then-assert` | A `const` typed broadly, then asserted back | Keep the precise type |
| `require-safety-comment-for-type-assertion` | An assertion, other than `as const`, with no `SAFETY:` comment above it or its statement | Say what is known and why it holds here |

## fixed-wait

`no-new-fixed-wait` runs on `instruments/` and the lab's stress scene. It rejects a new sleep, or a wait for a set number of animation frames, because such a check passes or fails by the machine's speed. Wait for the product to say it is done, as `instruments/gpuSettle.mjs` does.

A wait that must last a set time takes a comment with its reason, on its line or above it:

```js
// fixed-wait: a long press is 500 ms
await sleep(500)
```

`baseline.json` holds the number of fixed waits each file already had. More fails, and so does fewer: lower the number, or delete the entry at 0. Never raise one. A renamed file takes its entry with it, and `fixedWaitPlugin.test.ts` fails on an entry whose file is gone. A count cannot tell one wait from another, so swapping one for another passes.

It allows a timer that is an entry of `Promise.race`, and the pause of a poll: a loop whose header asks about the page, or whose body returns or breaks on such an answer within two statements of the wait. It wrongly counts a timer kept in a variable before it is raced, and the `setTimeout(0)` turns in the unit tests under `instruments/`.

It misses a helper imported under a name it does not know, a wait inside a string, and a condition that never comes true used as a sleep. `rules/no-new-fixed-wait.ts` lists the names it knows.

## gpu-retire

`no-direct-gpu-destroy` runs on `packages/react/src/gpu/`, except in tests. It rejects zero-argument `.destroy()` calls outside `gpuRetire.ts` (and `gpuTestDoubles.ts`, plus `device.destroy()` in `webgpu.ts`), because destroying a buffer or texture while an open frame still encodes or submits it makes WebGPU reject the whole command buffer. Call `retireGpuResource(device, resource)` from `./gpuRetire` instead.

## instrument-capture

- `no-clipped-screenshot-beyond-viewport` wants `captureBeyondViewport: false` beside `clip` in `.screenshot()`. Without it Chrome fires font-loading events, and Munari repaints every source on them (decisions.md #64). That can hide a stale picture. The clip must then lie inside the viewport.
- `no-held-browser-promise-across-await` rejects a browser call's promise kept while another `await` runs. If that step throws, closing the browser rejects the held promise, and Node exits before the real error is logged. Use `await Promise.all([held, step])`, or attach `.catch` first. It reads one block at a time.
- `no-floating-browser-promise` rejects a browser call that is neither awaited nor caught, for the same reason.
- `no-raw-screencast` rejects `send('Page.startScreencast')` outside the files it lists. A raw screencast does not prove that every frame was recorded. Use `instruments/recordPageFrames.mjs` or `handoff-fidelity/recorders.mjs`.
- `no-frame-count-capture` rejects a canvas read that waits only for a number of frames. An object can still be missing from the draw while its pipelines build (decisions.md #81). Use `isCompleteDraw` or `drawUntilComplete` from `instruments/completeDraw.ts`, and name a counter of complete draws `completeDraws`. It matches names ending in `frames`, not types.

## lab-scenes

These run on `apps/lab/src/scenes/` and `registry/` (decisions.md #121).

- `no-window-size` rejects the window's size: `innerWidth`, `innerHeight`, and `clientWidth` or `clientHeight` of the document element. A canvas need not cover the window. Use `getCanvasViewport(canvasId)`, or the rect of the element the size belongs to. Something that does cover the window takes `// oxlint-disable-next-line lab-scenes/no-window-size`, with the reason above it. It does not see an alias of `window`, `outerWidth` or `visualViewport`.
- `no-r3f-size-offset` rejects `left` and `top` of React Three Fiber's `size`, which it measures only on a resize or a scroll. Read `getCanvasViewport(canvasId)` in a `useCanvasFrame` callback.

## lazy-import

`no-bare-import` runs on `packages/core/src/` and `packages/react/src/`, except in tests. It rejects an `import()` that is not written inside a `lazyModule(…)` call, because nothing then downloads that code again after a dropped connection. Write `lazyModule(() => import('./code'), '…')` with the function from `@munari/core`. Its second argument says what could not load and what the page shows without it.

The rule does not check that a caller asks again. A feature that needs its code for as long as it lives uses `keepLoading`, or passes a wake that asks again.

`baseline.json` holds how many other uses each file has, with the reason they stay. More fails, and so does fewer: lower the number, or delete the entry at 0. A new entry needs a reason that says what downloads the code again, or why nothing has to. A renamed file takes its entry with it, and `lazyImportPlugin.test.ts` fails on an entry whose file is gone.

## mutation-records

`require-attribute-old-value` applies to a module that calls `withoutRestoredWrites`. Each `observe()` of attributes there must set `attributeOldValue: true`. Without it, an attribute that was removed looks unchanged, and the observer misses it. Write the options as an object literal, or a `const` in the same file with no spread. Call `withoutRestoredWrites` in the module that observes, because the rule does not follow records to another module.

## no-tautological-absence

In test files, this rejects `.not.toContain()`, `.not.toContainText()` and `.not.toHaveTextContent()` on a phrase that no longer appears in any code. Such a check passes forever. Assert the text that should be there, or delete the check.

## press-owner

`no-hand-followed-press` runs on `apps/lab/` and `registry/`, except in tests. It rejects a listener or a prop for `pointerup` or `mouseup`. In a file that also handles pointer or mouse moves, it rejects `setPointerCapture` and `lostpointercapture` too. The browser may never send the release, because the context menu, another tab or another window can take it, and the drag then goes on. Follow the press with `followPress` from `@petepetrash/munari`.

`baseline.json` holds how many uses each file already had, with the reason they stay. More fails, and so does fewer: lower the number, or delete the entry at 0. Never raise one. A renamed file takes its entry with it, and `pressOwnerPlugin.test.ts` fails on an entry whose file is gone.

A new release handler that follows no drag, such as one that reads the selected text, takes `// oxlint-disable-next-line press-owner/no-hand-followed-press`, with the reason above it. The rule does not see an event name held in a variable or an array, or a handler set as `onpointerup =`.

## r3f

- `no-global-invalidate` runs on `packages/`. It rejects the `invalidate` that `@react-three/fiber` exports, which throws when any root exists but is not configured yet (decisions.md #87). Use `state.invalidate()` or `useThree((s) => s.invalidate)`.
- `require-frame-step` runs on `packages/`, `apps/lab/` and `registry/`. It rejects the delta of a `useFrame` callback, which holds the whole idle gap after a pause. Use `useCanvasFrame` from `@petepetrash/munari` (decisions.md #114). It looks inside `useCallback` and `libraryFrame`. A callback it cannot read, such as an imported one, is rejected too.

## react-render

`no-ref-write` rejects a write to a ref's `current`, or to a property under it, while a component or hook renders. React can throw a render away, and the ref would keep its value. Copy a prop or state with a `useLatest(value)` hook, and move other writes into an effect, an event handler or a frame callback.

Setting a ref once is allowed as `if (ref.current == null) ref.current = …` or `ref.current ??= …`. `!ref.current` is rejected, because `0`, `''` and `false` would be written again on every render. It does not follow a ref through an alias or a helper, and it misses a method such as `ref.current.push(v)`.

## shader-loops

`no-fragment-loop` runs on `packages/`, `apps/lab/` and `registry/`, except in tests. It rejects a loop in a fragment shader. In Safari, one loop makes the whole shader cost several times more when a card is turned or bent, even when the loop is skipped ([platform.md #66](../../docs/platform.md)).

The rule reads the shader text the browser runs: the WGSL in a compiled `*.gen.ts` file, and WGSL written by hand in a string. For three.js, which writes its text at run time, it rejects a call of `Loop` from `three/tsl`. Write the steps out instead:

- in a `*.material.ts` file, `for (const i of tgpu.unroll(std.range(COUNT)))`, then run `munari compile`
- in a TSL `Fn`, a JavaScript `for`
- in WGSL written by hand, the steps themselves

In WGSL, a function that only a vertex or compute shader reaches may loop. The rule cannot tell which shader runs a TSL `Loop`, so one in a vertex shader needs an entry in `baseline.json`. It does not see WGSL that is put together from pieces smaller than a function.

`baseline.json` holds how many loops each file keeps, with the reason. More fails, and so does fewer: lower the number, or delete the entry at 0. A new entry needs a reason that says why its steps cannot be written out, or how many samples per pixel it draws. A renamed file takes its entry with it, and `shaderLoopsPlugin.test.ts` fails on an entry whose file is gone.

## surface-texture

`no-store-read` rejects a read of a Surface's capture that skips the texture's `repeat` and `offset`: `texture(capture, uv)`, `textureLoad`, `textureSize`, and `.load()` or `.size()` of the map node. Those reads show the space around the box and shrink the content (decisions.md #99). Use `surface.map.sample(uv)`, and take the size from the Surface's `size` node. It follows a parameter typed `SurfaceNodes`, but not a capture passed in another way, through an object or from another module.

## tsl

`named-uniform-array` wants `uniformArray(values, 'vec4').setName('ripples')`, chained, with a string literal that is unique in the material. An unnamed array gets a new name for each node, so two instances of one material cannot share a pipeline. It does not follow `uniformArray` through an alias or a wrapper.
