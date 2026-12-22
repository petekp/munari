# fixed-wait lint rule

A custom oxlint rule for the browser checks, loaded from `.oxlintrc.json`
(`jsPlugins` → `./tools/oxlint/fixed-wait/index.ts`). It runs on
`instruments/` and `apps/lab/src/scenes/stress/`, except
`instruments/gpuSettle.mjs`.

## The rule

**`no-new-fixed-wait`** rejects a new fixed wait: a sleep, or a wait for a set
number of animation frames. A check that waits this way passes or fails by how
fast the machine is. Wait for the product to say it is done, as
`instruments/gpuSettle.mjs` does.

A wait that has to last a set time, such as a held press, takes a comment on its
line or in the comment block above it. The reason after the colon is required.

```js
// fixed-wait: a long press is 500 ms
await sleep(500)
```

## The list of counts

`baseline.json` gives the number of fixed waits each file already had. A file
with more fails lint, and so does a file with fewer: lower its number, or delete
the entry at 0. Do not raise a number. The list is keyed by path, so a renamed
file takes its entry with it. `fixedWaitPlugin.test.ts` fails on an entry whose
file is gone.

A count cannot tell one wait from another. Removing one wait and adding a
different one in the same file passes.

## What it sees

- A `new Promise` that only a `setTimeout` resolves, in Node or in the page.
- A `new Promise` that resolves after `requestAnimationFrame`s, whether nested or
  counted down, or after a set time watched frame by frame.
- Calls to `sleep`, `delay`, `frames(n)`, `nextFrame`, `nextPaint`,
  `animationFrames`, `frameWait`, `settleFrames`, `pageFrameNow`,
  `waitForTimeout`, `waitFor` with a number or an upper-case constant,
  `pause` with an argument, and anything imported from `node:timers/promises`.
- Calls to a function in the same file that does nothing but one of these, or
  that is named as one of them and waits anywhere inside.

It does not count a timer that is an entry of `Promise.race`, a promise that
something other than the timer also resolves, or the pause of a poll. A poll is
a loop whose header asks about the page, or whose body has an
`if (…) return` or `break` on such an answer within two statements of the wait.

## What it cannot see

These fixed waits pass:

- A helper imported from another file under a name not listed above.
- A call to a helper in the same file that does more than wait and has another
  name. Its inner waits are counted once.
- A wait inside a string, such as code a source patch writes into a file.
- A busy loop on `performance.now()`, or a timer with no promise around it.
- `ctx.until(() => false, 300)`, a sleep written as a time limit.
- A timer whose callback reaches `resolve` through another function, or an
  executor that can also resolve early.
- A loop that paces input while its header asks about the page, such as
  `while (queue.length)`.
- Frames counted by how much was collected, such as `rows.length < count`.
- A promise that waits for a condition and also for a minimum time.

These are counted although they wait for nothing in the product:

- A helper that samples for a set number of frames, such as a redraw cost
  measurement.
- A timer limit kept in a variable before it is raced.
- The `setTimeout(0)` turns in the unit tests under `instruments/`.
