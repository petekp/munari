// Surface-frames source patches — the markers the probe's Vite plugin replaces in lab and package source.
// sourcePatches.test.ts checks each one against its file. The renderer-init
// marker moved to surfaceRendererFactory.ts in cd727d47 (2026-11-29) and the
// probe stopped applying it until this declaration was checked.
export const sourcePatches = [
  {
    probe: 'surface-frames',
    file: 'packages/react/src/primitives/surface/surfaceRendererFactory.ts',
    edits: [{
      marker: '    await renderer.init()',
      replacement: `
        await renderer.init()
        const probe = globalThis.gpuProbe
        if (probe) {
          const update = renderer.backend.updateTexture.bind(renderer.backend)
          renderer.backend.updateTexture = (texture, options) => {
            const source = probe.sources.get(texture)
            if (!probe.held(source)) return update(texture, options)
            probe.blocked++
            const edited = source.element.querySelector('.gallery-card[data-gallery-edit="1"]')
            if (edited && source.currentPaint()?.read >= probe.minimumRead) probe.freshPaint = true
            if (!probe.primed.has(texture)) {
              probe.primed.add(texture)
              const old = new OffscreenCanvas(source.canvas.width, source.canvas.height)
              return update(texture, { ...options, image: old })
            }
          }
        }`,
    }],
  },
  {
    probe: 'surface-frames',
    file: 'packages/react/src/primitives/surface/surfaceSourceRuntime.ts',
    edits: [{
      marker: '  texture.onUpdate = () => {',
      replacement: `
      const probe = globalThis.gpuProbe
      if (probe) {
        probe.sources.set(texture, source)
        let onUpdate = texture.onUpdate
        Object.defineProperty(texture, 'onUpdate', {
          get: () => probe.held(source) ? null : onUpdate,
          set: callback => { onUpdate = callback },
        })
      }
      texture.onUpdate = () => {`,
    }],
  },
  {
    probe: 'surface-frames',
    file: 'apps/lab/src/scenes/gallery/galleryCrossing.ts',
    edits: [{
      marker: '      setP(from + (to - from) * springEase(q, tune.crossingSpring))',
      replacement: `
      if (globalThis.gpuProbe && !globalThis.gpuProbe.finish && q >= 1) {
        setP(from + (to - from) * 0.98)
        globalThis.gpuProbe.pausedCrossing = true
        raf = requestAnimationFrame(step)
        return
      }
      setP(from + (to - from) * springEase(q, tune.crossingSpring))`,
    }],
  },
  {
    probe: 'surface-frames',
    file: 'apps/lab/src/scenes/gallery/Gallery.tsx',
    edits: [{
      marker: '      <div className="gallery-figure">',
      replacement: `
      <div className="gallery-figure">
        {globalThis.gpuProbe && revision === 1 && <div style={{position:'absolute', inset:0, background:'#ff00ff', zIndex:1}} />}`,
    }],
  },
  {
    probe: 'surface-frames',
    file: 'apps/lab/src/scenes/glass/Glass.tsx',
    edits: [{
      marker: "'linear-gradient(180deg, rgba(6,8,12,0.62) 0%, rgba(6,8,12,0.44) 55%, rgba(6,8,12,0.30) 100%)'",
      replacement: "globalThis.gpuProbe ? '#ff00ff' : 'linear-gradient(180deg, rgba(6,8,12,0.62) 0%, rgba(6,8,12,0.44) 55%, rgba(6,8,12,0.30) 100%)'",
    }],
  },
  {
    probe: 'surface-frames',
    file: 'packages/core/src/paint/rasterizedSource.ts',
    edits: [
      {
        marker: '    let drawn: ReturnType<typeof drawRaster> | undefined\n    try {\n      const selection = sourceSelection.read()\n      const image = await rasterize(body.frame, scaleX, scaleY, { selection })',
        replacement: `    let drawn: ReturnType<typeof drawRaster> | undefined
    const check = globalThis.frameProbe?.gallery
    const card = element.querySelector('.gallery-card')
    const item = card?.getAttribute('data-item')
    const edit = card?.getAttribute('data-gallery-edit')
    try {
      if (check && edit && edit !== '0') {
        check.pendingEdit = edit
        await check.fresh
      }
      const selection = sourceSelection.read()
      const image = await rasterize(body.frame, scaleX, scaleY, { selection })
      if (check && check.pauseOld && item === 'genie' && edit === '0') {
        check.oldPending = true
        await check.old
      }`,
      },
      {
        marker: '      if (drawn && !disposed) body.completePaint(box, changesDuringPaint, read, drawn)',
        replacement: `      if (drawn && !disposed) {
        body.completePaint(box, changesDuringPaint, read, drawn)
        if (check) {
          check.captures.push({ item, edit, read })
          if (item === 'genie' && edit === '0' && check.oldPending) check.oldPublished = true
        }
      }`,
      },
    ],
  },
  {
    probe: 'surface-frames',
    file: 'apps/lab/src/lib/surfaceFrames.ts',
    edits: [
      { marker: '  return uploaded', replacement: '  return true', when: context => context.staleGpuControl === true },
      {
        marker: '        minimumRead = source.nextRead()',
        replacement: '        minimumRead = source.nextRead(); if (globalThis.gpuProbe) globalThis.gpuProbe.minimumRead = minimumRead',
      },
      {
        marker: 'frame.paint.read >= minimumRead',
        replacement: '(frame.paint.read >= minimumRead || (globalThis.frameProbe?.acceptStale && globalThis.frameProbe.gallery.oldPublished))',
      },
    ],
  },
  {
    probe: 'surface-frames',
    file: 'apps/lab/src/scenes/glass/glassSdf.tsx',
    prefixFor: context => `import {isCompleteDraw as __surfaceFramesIsCompleteDraw} from ${JSON.stringify(context.completeDrawModule)};\n`,
    // Until its pipelines are built, Glass draws its scene through the same
    // blit. A canvas shows a changed material's last built look while the new
    // one builds (decisions.md #81), so that draw would put color on screen
    // under the colorless fault.
    edits: [{
      marker: '    if (!built || panels.length === 0) {',
      replacement: `
      if (globalThis.frameProbe?.glass?.fault) blitMesh.visible = false
      if (!built || panels.length === 0) {`,
    }, {
      marker: '    if (frameOutput) frameOutput.draw(blitMesh, drawFinal, sampledFrames)\n    else drawFinal()',
      replacement: `
      const check = globalThis.frameProbe?.glass
      const fault = check?.fault
      blitMesh.visible = fault !== 'skip' && fault !== 'early'
      blit.material.colorWrite = fault !== 'colorless'
      if (fault === 'early') {
        for (const { presenter } of sampledFrames) {
          presenter.prove()
          presenter.present()
        }
      }
      frameOutput.draw(blitMesh, drawFinal, sampledFrames)
      if (check) {
        check.samples = sampledFrames.length
        check.heard = panels.filter(({ presenter }) => presenter.hearsPointer()).length
        if (__surfaceFramesIsCompleteDraw(gl)) check.completeDraws++
        if (check.requestDraws) invalidate()
      }`,
    }],
  },
]
