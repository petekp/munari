// gate:gpu-scroll-sync source patches — the served edits behind the gate's
// deliberate faults. `camera-over-canvas` (faults.mjs) keeps the camera over
// the middle of the canvas while every step still draws. The other belongs to
// the element layouts. The `element-fixed` page sets
// `__scrollSyncPlacementFault`, and while it is set the placement refusal
// lets a canvas fixed over the page draw copies of elements that scroll under
// it (decisions.md #124). The copies must then trail the page, or the stripe
// check cannot see an ElementSurface fall behind a scroll. Every other page
// leaves the flag unset and runs the shipped refusal. The third group takes one
// rule of decisions.md #153 out while `__scrollDrawsFault` names it, which only
// scrollDraws.mjs sets.

const fault = (name) => `globalThis.__scrollDrawsFault === '${name}'`

export const sourcePatches = [
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/primitives/elementPlacement.ts',
    served: true,
    edits: [{
      marker: 'export function elementPlacementRefusal(element, canvas) {',
      replacement: 'export function elementPlacementRefusal(element, canvas) {\n\tif (globalThis.__scrollSyncPlacementFault) return null;',
    }],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/gpu/canvasCamera.ts',
    served: true,
    edits: [{
      marker: 'if (length <= shown + FITS_SLACK_PX) return 0;',
      replacement: 'return 0;',
      when: (context) => context.fault === 'camera-over-canvas',
    }],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/primitives/surface/canvasScroll.ts',
    served: true,
    edits: [
      {
        marker: 'return target instanceof Element && overlaps(',
        replacement: `if (${fault('box-ignored')}) return false;\n\tif (${fault('box-anywhere')}) return target instanceof Element;\n\treturn target instanceof Element && overlaps(`,
      },
      { marker: 'if (inWindow(canvasBox)) return', replacement: `if (inWindow(canvasBox) || ${fault('draw-out-of-view')}) return` },
      { marker: 'placeReads.add(canvas);', replacement: `if (!(${fault('light-ignored')})) placeReads.add(canvas);` },
      { marker: 'canvas.missed ||= changed(canvasBox);', replacement: `if (!(${fault('change-forgotten')})) canvas.missed ||= changed(canvasBox);` },
    ],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/gpu/gpuEngine.ts',
    served: true,
    edits: [{ marker: 'return mayHaveMoved && (scroll.shows.place', replacement: `return mayHaveMoved && (${fault('place-always-shown')} || scroll.shows.place` }],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/gpu/surfaceTick.ts',
    served: true,
    edits: [{ marker: 'frame.runsOnFrame = true;', replacement: `frame.runsOnFrame = !(${fault('app-code-ignored')});` }],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/gpu/gpuView.ts',
    served: true,
    edits: [{
      marker: 'if (!samePicture(drawn, now)) internal',
      replacement: `if (${fault('view-edge-ignored')}) return;\n\t\tif (${fault('view-always-draws')} || !samePicture(drawn, now)) internal`,
    }],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/gpu/SurfaceCanvas.tsx',
    served: true,
    edits: [{ marker: 'if (syncViewport(false, event.target)) schedule();', replacement: `if (syncViewport(false, event.target)) ${fault('draw-per-event')} ? renderFrame() : schedule();` }],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/primitives/surface/surfaceHostBridge.tsx',
    served: true,
    edits: [
      { marker: 'if (host.ticks().length === 0) return;', replacement: `if (host.ticks().length === 0 && !(${fault('no-surfaces')})) return;` },
      {
        marker: 'isStale || runsAppFrames(get())',
        replacement: `isStale || ${fault('place-always-shown')} || !(${fault('app-code-ignored')}) && runsAppFrames(get())`,
      },
    ],
  },
  {
    probe: 'gpu-scroll-sync',
    file: 'packages/react/src/primitives/surface/useFollowPlacement.ts',
    served: true,
    edits: [{ marker: 'if (!movedOnCanvas()) stepRoute.current();', replacement: `if (!movedOnCanvas()) ${fault('content-left-behind')} || stepRoute.current();` }],
  },
]
