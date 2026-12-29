// Glass-performance source patches — the markers the probe's Vite plugin replaces to time each Glass pass.
// sourcePatches.test.ts checks each one against its file.
export const sourcePatches = [
  {
    probe: 'glass-performance',
    file: 'packages/react/src/primitives/surface/surfaceRendererFactory.ts',
    edits: [{
      marker: '  const renderer = new WebGPURenderer(options)',
      replacement: '  const renderer = new WebGPURenderer({ ...options, trackTimestamp: true, ...(window.__glassFinalAA === false ? { antialias: false, samples: 0 } : {}) })',
    }],
  },
  {
    probe: 'glass-performance',
    file: 'apps/lab/src/scenes/glass/glassSdf.tsx',
    prefix: "import {begin as diagBegin,end as diagEnd,draw as diagDraw,includePanel as diagInclude,frozenTime as diagFrozenTime} from 'virtual:glass-diagnostic'\n",
    edits: [
      { marker: '      u.time.value = restClock ? restClock.time() : now', replacement: '      u.time.value = diagFrozenTime() ?? (restClock ? restClock.time() : now)' },
      { marker: '    const now = clock.elapsedTime', replacement: '    const now = diagBegin(gl, panels, w, h, [...sdfInk.values()].filter(Boolean).length, camera, scene, clock.elapsedTime, restClock)' },
      { marker: '    gl.render(scene, camera)', replacement: "    diagDraw(gl, 'world', scene, camera)" },
      { marker: '      gl.render(blitScene, quadCam)', replacement: "      diagDraw(gl, 'blit', blitScene, quadCam)\n      diagEnd(gl)" },
      {
        marker: '    for (const p of panels) {\n      const g = p.group.current!',
        replacement: "    for (const p of panels) {\n      if (!diagInclude(p.label)) continue\n      const g = p.group.current!",
      },
      { marker: '      gl.setRenderTarget(dst)\n      gl.render(glassScene, quadCam)', replacement: '      gl.setRenderTarget(dst)\n      diagDraw(gl, p.label, glassScene, quadCam)' },
      { marker: 'const drawFinal = () => gl.render(blitScene, quadCam)', replacement: "const drawFinal = () => diagDraw(gl, 'blit', blitScene, quadCam)" },
      { marker: '    if (liveWaves > 0) invalidate()\n  }, 1)', replacement: '    diagEnd(gl)\n    if (liveWaves > 0) invalidate()\n  }, 1)' },
    ],
  },
]
