// Scene-density source patches — the observation point and the fault run.mjs serves into the lab.
// sourcePatches.test.ts checks each marker against its file. render-read puts
// back the read that this probe exists to catch: the display's ratio read at
// render, so a ratio change waits for an unrelated re-render.
export const sourcePatches = [
  {
    probe: 'scene-density',
    file: 'apps/lab/src/scenes/genie/GenieCamera.tsx',
    edits: [{
      marker: 'Math.max(CANVAS_DPR[0], useSurfaceDevicePixelRatio())',
      replacement: 'Math.max(CANVAS_DPR[0], window.devicePixelRatio)',
      when: context => context.fault === 'render-read',
    }],
  },
  {
    probe: 'scene-density',
    file: 'apps/lab/src/scenes/flight/FlightCardSurface.tsx',
    edits: [{
      marker: 'densitySupply(atAltitude, useSurfaceDevicePixelRatio(),',
      replacement: 'densitySupply(atAltitude, window.devicePixelRatio,',
      when: context => context.fault === 'render-read',
    }, {
      marker: '  const handleFrame = useCallback(',
      replacement: '  if (isFlying) window.__sceneDensity = density\n  const handleFrame = useCallback(',
    }],
  },
]
