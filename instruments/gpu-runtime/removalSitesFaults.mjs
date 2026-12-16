// Removal site faults — the served edits that break how a lifted /gpu Surface
// gets its page back when the canvas or the sampler that presents it goes
// while the Surface stays (decisions.md #95, #126). `sourcePatches.mjs` adds
// them to gate:gpu's faults; each names cases in `removalSitesCheck.mjs`.

export const removalSitesFaults = {
  'host-leave-unreturned': {
    about: 'a lifted Surface whose canvasId changes disposes its capture source before the page takes its content back, so the slot shows empty',
    cases: /^move content to /,
    fails: /the page slot did not show its content in the move's own task|the Surface showed nowhere in frames/,
  },
  'sampler-leave-unreturned': {
    about: 'a sampler that leaves the scene stays counted as presenting the drawInScene={false} Surface it sampled, so that Surface stays released with nothing drawing it',
    cases: /^sampler (unmount|stop|land) /,
    fails: /Sampled's page (stayed held|was still held|slot did not hold its content)/,
  },
  'sampler-cull-dropped': {
    about: 'a sampler whose draw did not sample the drawInScene={false} Surface in a frame leaves, so a culled sampler hands the Surface back to the page while it stays lifted',
    cases: /^sampler cull /,
    fails: /Sampled's page came back while its sampler was off the canvas/,
  },
  'draw-mode-unreturned': {
    about: 'a Surface whose drawInScene changes keeps its crossing, so a page released for the old mode stays released before any draw in the new mode shows it',
    cases: /^sampler draw-(off|on-pending) /,
    fails: /Sampled's page was still held after the change settled|Sampled's page was held while nothing drew it/,
  },
  'draw-mode-warmup-skipped': {
    about: 'a Surface whose drawInScene turns on while its page still shows keeps a crossing that stands past the page, so its first draw releases the page onto a placeholder',
    cases: /^sampler draw-on-pending /,
    fails: /Sampled's page was released while its draw bound a placeholder/,
  },
  'draw-mode-after-paint': {
    about: 'a Surface whose drawInScene changes asks for its restart at the next scheduled frame, after the paint, so that paint shows its page late or beside the old mode\'s draw',
    cases: /^sampler draw-off /,
    fails: /the canvas did not draw between the drawInScene change and its paint/,
  },
  'landing-redraws': {
    about: 'a Surface that unregisters asks for a draw before the paint even when the last frame did not show it, so every landing draws twice',
    cases: /^sampler land /,
    fails: /the canvas drew again before the paint after Sampler landed/,
  },
  'draw-off-keeps-material': {
    about: 'a Surface that stops drawing in the scene keeps its material, which then stands in for a new material whose texture has nothing to show',
    cases: /^sampler draw-on-pending /,
    fails: /Sampled's page was released while its draw bound a placeholder/,
  },
}

const when = name => context => context.fault === name

export const removalSitesPatches = [
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/host.ts',
    served: true,
    edits: [{
      marker: 'if (shownByLastFrame.has(surface.id)) internal.drawBeforePaint();',
      replacement: 'internal.drawBeforePaint();',
      when: when('landing-redraws'),
    }],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/surfaceRuntime.ts',
    served: true,
    edits: [{
      marker: 'if (surface.onPage) holdDom();',
      replacement: '',
      when: when('host-leave-unreturned'),
    }, {
      marker: 'if (!sampler?.drawsInScene() || frame.drewColor.has(id)) samplers.delete(id);',
      replacement: '',
      when: when('sampler-leave-unreturned'),
    }, {
      marker: 'const sampler = internal?.surfaces.get(id);',
      replacement: 'const sampler = undefined;',
      when: when('sampler-cull-dropped'),
    }, {
      marker: 'if (!crossingDraws(surface.crossing.phase).gl) return;',
      replacement: 'if (surface.pageHeld || !crossingDraws(surface.crossing.phase).gl) return;',
      when: when('draw-mode-warmup-skipped'),
    }, {
      marker: 'hostInternals.get(surface.inputs.host)?.drawBeforePaint();',
      replacement: 'surface.inputs.host.invalidate();',
      when: when('draw-mode-after-paint'),
    }],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/Surface.tsx',
    served: true,
    edits: [{
      marker: 'if (drawModeChanged) surface.restartFromPage();',
      replacement: '',
      when: when('draw-mode-unreturned'),
    }, {
      marker: 'if (engine && !drawInScene) engine.releaseSurfaceMaterial(surface.gpu, hostInternals.get(host));',
      replacement: '',
      when: when('draw-off-keeps-material'),
    }],
  },
]
