# Flight handoff and held input

- `npm run gate:gpu-flight-handoff` records Flight's liftoff and landing on both engines at 1× and 2×. The opening comment in [run.mjs](run.mjs) lists what it checks.
- `node instruments/gpu-flight-handoff/crumple.mjs` repeats two fixed folds on both engines at 1× and 2×. It fails on changes to the captured texture, GPU canvas or screenshot and checks that Undo visibly unfolds the card.
- `npm run probe:surface-status` checks the reason each Surface gives for staying on the page, its recovery, and a renderer that cannot load.
- `node instruments/gpu-flight-handoff/held-input.mjs [scenario…]` checks page input, the first frame of a GPU video, and what the native fallback loads. For `video-pixels`, `HELD_INPUT_VIDEO_URL` plays another clip from this repository.

The held-input times start with a decoded video and a ready renderer. Warm-up times end when the work is submitted, not when the GPU finishes.
