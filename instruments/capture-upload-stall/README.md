# capture-upload-stall

`npm run probe:capture-upload-stall` measures what each upload of a capture
canvas into a WebGPU texture costs the page, with capture canvases forced to
GPU storage and to CPU storage (`willReadFrequently`). It is a measurement
with no speed threshold. It exists because [decision #74](../../docs/decisions/capture.md#74)
gives capture canvases CPU storage on a software adapter, and the numbers it
cites had no committed probe behind them.

Per upload it records two readings:

- the main-thread time of the `copyExternalImageToTexture` call whose source
  is a capture canvas;
- the longer of two page frame intervals: the one that holds the call and the
  one after it (`uploadStall.ts`).

It also records, for the 1200×800 canvas, the time until
`queue.onSubmittedWorkDone()` resolves after the upload. Beside them it
reports every page frame interval during the flights and each flight's time
from press to landing, per storage, so an upload's frame interval can be read
against the frames around it.

It reports the median, p95 (nearest rank) and maximum of each, per storage and
per canvas size, with the Chrome version, the adapter (`isFallbackAdapter`,
vendor, architecture), the capture engine and the device scale.

The uploads come from the lab's Genie scene. Each load minimizes and restores
each of the four windows in turn, so the scene uploads its own captures while
it renders a flight. Once per flight, about 100 ms after the press, the probe
also draws a 1200×800 canvas made by the library's `captureContext`, and
uploads it in the next frame on the Genie renderer's device.

Both storages run in one browser, alternating by page load (cpu, gpu, gpu,
cpu, ...). The served `captureMemory.ts` takes the storage from the page
instead of from `isFallbackAdapter` (`sourcePatches.mjs`); the library is not
changed. The run fails unless every timed upload's canvas reports its arm's
`willReadFrequently` from `getContextAttributes()`, every upload has two
frame intervals around it, both arms timed Genie uploads, and each arm has at
least `MIN_UPLOADS` uploads at every canvas size the run saw.

`FAULT=arm-ignored` leaves the storage to the adapter, so one arm measures the
other's storage. The run must fail on its storage check.

## Environment

- `LOADS` (2): page loads per storage.
- `CYCLES` (2): rounds of eight flights per load. One round gives 8 uploads of
  the 1200×800 canvas, so the defaults give 32 per storage. On an M2 at DPR 2
  one round gave each Genie canvas size at least 9 uploads under SwiftShader
  and 21 under Metal.
- `DPR` (2): device scale; the viewport is 1280×860.
- `ENGINE`: `html-in-canvas` or `snapdom`. Unset takes the page's default
  and records it.
- `MIN_UPLOADS` (30): the fewest 1200×800 uploads an arm may have.
- `CAPTURE_UPLOAD_STALL_OUTPUT`: where `summary.json` goes.

On Linux, `webgpuChrome.mjs` already renders through SwiftShader, so the
default run measures the software adapter there.

## Limits

Headless Chrome, the Vite development build, lamp presses rather than drags.
The timing belongs to the machine's GPU, driver, Chrome version and binary. On a hosted Linux runner, CPU-storage uploads took about 15 to 20 times longer in full Chrome for Testing 159 than in chrome-headless-shell 158, so compare runs of the same binary only. GPU-process
time that delays no page frame is not seen. The Genie canvases' sizes follow
the windows and the device scale, and `summary.json` lists them. The
1200×800 canvas is drawn with flat color and text, not page content.
