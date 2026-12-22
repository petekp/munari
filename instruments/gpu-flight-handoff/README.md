# gpu-flight-handoff

`npm run gate:gpu-flight-handoff` records Flight's liftoff and landing on both
capture engines. The opening comment in [run.mjs](run.mjs) lists what it checks.

## held-input

Run `node instruments/gpu-flight-handoff/held-input.mjs` for page input, the
first GPU video frame, and native fallback resource checks. Timings begin with
decoded media and a ready renderer. Warm-up step time ends at submission and
excludes GPU completion.

Set `HELD_INPUT_VIDEO_URL` to a repository clip served by the fixture's Vite server to replay the first-frame check.

```sh
HELD_INPUT_VIDEO_URL=/.scratch/verify/fixture-4k.mp4 node instruments/gpu-flight-handoff/held-input.mjs video-pixels
```

## surface-status

Run `npm run probe:surface-status` to check per-Surface reasons, recovery,
callback replacement, and status delivery when the renderer chunk cannot load.
