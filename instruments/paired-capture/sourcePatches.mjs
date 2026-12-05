// Paired-capture source patches — the markers the probe replaces in the served capture-transition code
// and in the postcard stamp. Markers match Vite's served JavaScript, so
// sourcePatches.test.ts transforms each file before it counts them.
// The page's window.handoff.fault names the run's fault, so one transform serves every run:
// true moves the DOM update to the outgoing copy, and with STALE_GPU=1 a phase name
// reports that phase's upload early.
// A hosted Linux runner renders in software: a capture took 5-10 s after the click and the
// overlay drew about once a second (measured 2026-12-03 on GitHub's ubuntu-latest). Every
// probe wait, and the transition's own 1 s request bound (decisions.md #77), scales to it.
// The gate checks draw and upload order, which that wall-clock bound does not decide.
export const WAIT_MS = 60_000

export const sourcePatches = [
  {
    probe: 'paired-capture',
    file: 'packages/react/src/primitives/captureTransitionEffect.ts',
    served: true,
    edits: [
      {
        marker: 'renderer.initTexture(texture);',
        replacement: 'window.holdUpload(renderer, texture); renderer.initTexture(texture);',
        when: context => context.staleGpu === true,
      },
      {
        marker: 'return uploaded;',
        replacement: 'return uploaded || (!!window.handoff.fault && window.handoff.requested === window.handoff.fault);',
        when: context => context.staleGpu === true,
      },
      { marker: 'CAPTURE_REQUEST_LIMIT_MS = 1e3;', replacement: `CAPTURE_REQUEST_LIMIT_MS = ${WAIT_MS};` },
      {
        marker: 'gl.domElement.dataset.apiCaptureConsumer = "";',
        replacement: 'gl.domElement.dataset.apiCaptureConsumer = ""; window.handoff.gl = gl; window.handoff.invalidate = invalidate;',
      },
      { marker: 'pending.current = current;', replacement: 'pending.current = current; window.handoff.requested = phase;' },
      {
        marker: 'if (status.status === "error" || status.status === "unsupported") {',
        replacement: 'if (status.status === "error" || status.status === "unsupported") { window.handoff.failure = status;',
      },
      {
        marker: 'if (!matches) return;',
        replacement: 'window.handoff.last = [status.status, frame && [frame.width, frame.height], source.size]; if (!matches) return;',
      },
      {
        marker: 'current.job.run.copy(frame, incoming ? "after" : "before");',
        replacement: 'current.job.run.copy(frame, incoming ? "after" : "before"); window.handoff.copies.push(incoming ? "after" : "before");',
      },
      {
        marker: 'current.phase = "present-before";',
        replacement: 'current.phase = "present-before"; if (window.handoff.fault) presented();',
        when: context => context.staleGpu !== true,
      },
      {
        marker: 'const presented = () => {',
        replacement: 'const presented = () => { if (window.handoff.draw) window.handoff.draws++;',
      },
    ],
  },
  {
    probe: 'paired-capture',
    file: 'apps/lab/src/scenes/postcard/PostcardStamp.tsx',
    served: true,
    edits: [{
      marker: 'element.visible = !!active.current?.visible;',
      replacement: 'element.visible = !!active.current?.visible && window.handoff.draw;',
    }],
  },
]
