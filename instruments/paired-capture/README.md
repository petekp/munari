# Paired state captures

Run `npm run gate:paired-capture`. It starts the lab's Vite server, which
applies the probe's source patches. Add `-- native` or `-- snapdom` to run one
engine, and `STALE_GPU=1` for the upload checks below. The browser fetches
without Puppeteer request interception: interception stalled the lamp's relief
worker on its module imports in about one hosted-runner page load in five. Every screenshot waits for a draw
of the overlay canvas that held no object back (decisions.md #81;
`completeDraw.ts`), because the postcard stamp mounts hidden and joins the
draw once its pipelines are built. This lab check pauses the outgoing screen draw and compares
painted pixels before the draw, over the committed DOM, and after the
overlay ends. It repeats with the update moved to the outgoing texture copy
and requires the same assertion to reject that early commit. The lab's Distortion Wave scene no longer uses the capture
transition, so only the postcard scene is checked. Postcard uses a
scaled card, verifies the incoming stamp with the live card hidden, and
checks that typing releases the cover while focus stays on the same input.
The clock is frozen for pixel comparisons, so this does not measure latency.

Set `STALE_GPU=1` to block each texture upload in turn. The outgoing
upload must precede both the copy and the live update. The outgoing
pixels must stay visible while the incoming upload is blocked. The
probe bypasses each guard separately and checks that its assertion
rejects the early handoff.

`useCaptureTransition` attempts each accepted synchronous update once.
If the callback throws, the hook reports the original error asynchronously.
It abandons that action’s effect, preserves changes already made by the
callback, and continues later updates in order. The same policy applies
when pending work falls back to the page or the renderer detaches.
