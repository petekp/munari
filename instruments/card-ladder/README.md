# card-ladder

Manual probe that measures how `/gpu` `<Surface>` cost scales across `1`, `8`, `24`, and `64` identical rounded cards in one `<SurfaceCanvas pointerMode="surfaces">`. Not wired into CI.

## Usage

```sh
ROUNDS=3 COUNTS=1,8,24,64 CARD_LADDER_OUT=/tmp/card-ladder.json node instruments/card-ladder/run.mjs
```

Environment variables:
- `COUNTS`: comma-separated card counts (default `1,8,24,64`).
- `ROUNDS`: interleaved rounds; odd rounds reverse the count order (default `3`).
- `MODES`: comma-separated subset of `active`, `scroll`, `hover` (default `active,scroll,hover`).
- `CARD_LADDER_OUT`: path to write raw rows and per-`(mode, count)` summary JSON.

## Modes

- `active`: 8-column `144×84` grid (all 64 fit inside `1280×820`), `frameloop="always"`, `overscan={-1}`, 60 `rAF` frames.
- `scroll`: 4-column `220×112` grid (`min-height: 2080px` so all four counts scroll across `maxScroll = 1260px` at `1280×820`), `frameloop="demand"`, default `overscan={320}`, 48 stepped scroll increments from top to bottom.
- `hover`: 8-column `144×84` grid (all 64 fit inside `1280×820`), `frameloop="demand"`, `overscan={-1}`, `pointerRoute="relay"`, 60 `pointermove` steps across card 0.

## Metrics

Each case opens a fresh page at `1280×820` DPR 2, installs `passTimer.mjs`, counts `GPUQueue.prototype.submit` and `Document.prototype.elementsFromPoint`, and reads CDP `Performance.getMetrics` deltas (`TaskDuration`, `ScriptDuration`, `LayoutCount`, `RecalcStyleCount`). The run fails if any page logs console/page errors or records `untimed > 0`.

## Limits

- Synthetic identical cards (plain text and one button; no video, finishes, shadows, or backdrop blur).
- Single machine and Chrome build; headless Chrome reports no display presentation latency.
- `passMs` adds the active-interval union of each frame's render passes in `BigInt` nanoseconds (`instruments/passTimer.mjs`); it leaves out idle gaps between passes, uploads, copies, CPU work, presentation, and overlap across adjacent frames.
- `scroll` uses default 320 px overscan so cards outside the window leave the draw list; `active` and `hover` pass `overscan={-1}` so all `N` cards stay live.
