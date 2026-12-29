# Shared light layout

These checks draw 17 finish cards in one page layout, on one `/gpu` canvas under one light. They have no npm script, and CI runs only `lightResponse.test.ts` and `materialSweep.test.ts`, with the unit tests.

Run `npm run build -w @petepetrash/munari`, then start the server from this folder. It prints its address and results folder.

| Command | What it checks |
| --- | --- |
| `node serve.mjs` | Serves the page |
| `node run.mjs <origin> <folder> [engine [--raised]]` | Frame times and the light's response |
| `node report.mjs <result.json>` | Prints a saved result |
| `node contrast.mjs <origin> <folder>` | Text contrast |
| `node overlap.mjs <origin> <out.json>` | Clicks where cards overlap |
| `node scrollAlignment.mjs <origin> <folder> [engine]` | Cards stay on the page while it scrolls |
| `node scrollLighting.mjs <origin> <out.json> [engine]` | Lighting while the page scrolls |
| `node sectionReveal.mjs <origin> [engine]` | A section's cards appear together |
| `node compareMaterials.mjs <reference> <candidate> <folder> [options]` | The cost of two builds |
| `node lighting-requests/run.mjs [dist]` | The page downloads only the lighting it uses |
| `node startupReport.mjs <receipt.json> [trace.json]` | Prints a startup trace |

`<engine>` is `html-in-canvas` or `snapdom`. The server takes `MUNARI_LIGHT_HOST`, `MUNARI_LIGHT_PORT`, `MUNARI_LIGHT_RESULTS` and `MUNARI_DIST`.

On a phone, serve the page over HTTPS that the phone trusts. Open `/?run=1`, `/?check=scroll-light&engine=snapdom` or `/?check=material-cost&mode=opaque&rig=softbox&engine=snapdom`, and keep it in front until it says Saved. For a startup trace, start the server with `MUNARI_STARTUP_PROFILE=1` and add `&startup=trace&runId=<id>`.

Three checks run their own control each time, and fail if they miss it: a card without a finish in `run.mjs`, a card moved by 16 px in `scrollAlignment.mjs`, and cards revealed one by one in `sectionReveal.mjs`. `overlap.mjs` has none.

## Limits

- Scrolling pixels are checked only where the scroll stops to take a sample.
- GPU times come from `passTimer.mjs`, which sums each render pass (leaving out CPU, inter-pass work, uploads and presentation, and counting overlapping tiled passes twice; not comparable to older single-span readings).
- Nothing here measures when a phone's display shows a frame.
