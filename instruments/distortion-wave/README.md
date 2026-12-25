# Distortion wave

These checks cover the lab's distortion wave. Start the lab first and set `WAVE_URL` to its address, because the default port, 5188, is not the one `npm run dev` serves. CI runs none of them.

- `node instruments/distortion-wave/run.mjs [native|snapdom|disabled]` checks pixels, frame timing and interactions.
- `cadence.mjs` checks that a Like wave changes the button in every image recorded from 300 to 1500 ms after the click takes effect.
- `reveal.mjs` checks that overlapping waves reveal each state in click order.
- `overlap.mjs [native|snapdom]` checks that repeated waves never show a black background. `WAVE_CLICKS` sets the number of clicks, 12 by default.

`WAVE_CASES` picks pixel cases. `WAVE_PIXELS=0`, `WAVE_TIMING=0` and `WAVE_INTERACTIONS=0` each skip a pass, and `WAVE_OUTPUT` sets the output folder. `MUNARI_BACKEND=webgl2` runs the WebGL 2 fallback.

The cases with the overlay hidden are the controls, and each must show no wave.

## Limits

- The timing pass measures from the click to the DOM change, not to the first frame shown.
- The pixel pass runs at the Slow setting. It shows that a wave moves and ends on native pixels, not that every frame was shown.
- Timings describe one machine. Compare only runs of the same script on the same machine.
