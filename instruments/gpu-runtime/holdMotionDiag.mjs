// DIAGNOSTIC ONLY (pkp/hold-motion-62-diag): served logging of the hold's copies, uploads and motion stops.

const BAR = 'document.getElementById("form").lastElementChild.getAnimations()[0]'
const log = (expr) => `(globalThis.__holdDiag ??= []).push({ t: Math.round(document.timeline.currentTime), ...${expr} });`
export const diagPatches = [
  {
    probe: 'gpu-runtime', file: 'packages/react/src/gpu/elementSurfaceCopy.ts', served: true,
    edits: [
      { marker: 'stopped = held;', replacement: `stopped = held;${log(`{ kind: "stop", read, pose: Math.round(shown.motion.get(${BAR})), now: Math.round(${BAR}.currentTime) }`)}` },
      { marker: 'if (shown) stopped.motion.moveTo(shown.motion);', replacement: `${log(`{ kind: "follow", read, pose: shown && Math.round(shown.motion.get(${BAR})) }`)}if (shown) stopped.motion.moveTo(shown.motion);` },
      { marker: 'held.motion.resume();', replacement: `${log(`{ kind: "resume", now: Math.round(${BAR}.currentTime) }`)}held.motion.resume();` },
      { marker: 'if (!shown) return null;', replacement: `if (!shown) { ${log('{ kind: "noStop", read }')} return null; }` },
      { marker: 'source?.setSize(width, height);', replacement: `${log(`{ kind: "copy", nextRead: source?.nextRead(), pose: Math.round(copied.motion.get(${BAR})), uploaded: surface.gpu.tex?.uploadedRead() }`)}source?.setSize(width, height);` },
    ],
  },
  {
    probe: 'gpu-runtime', file: 'packages/react/src/primitives/elementCopyFollow.ts', served: true,
    edits: [
      { marker: 'const build = new AbortController();', replacement: `const build = new AbortController();${log('{ kind: "build" }')}` },
      { marker: 'if (dropped()) return;', count: 2, replacement: `if (dropped()) { ${log('{ kind: "dropped" }')} return; }` },
      { marker: 'const holdMovedFocus = (blurred) => {', replacement: `const holdMovedFocus = (blurred) => {${log('{ kind: "focusMove", blurred, building: !!building }')}` },
    ],
  },
  {
    probe: 'gpu-runtime', file: 'packages/react/src/primitives/elementCopyMotion.ts', served: true,
    edits: [{ marker: '\treturn {\n\t\tposes: readMotionPoses(animations),', replacement: `\t${log(`{ kind: "read", pose: Math.round(${BAR}.currentTime), state: ${BAR}.playState, pending: ${BAR}.pending }`)}return {\n\t\tposes: readMotionPoses(animations),` }],
  },
  {
    probe: 'gpu-runtime', file: 'packages/core/src/paint/pageHold.ts', served: true,
    edits: [
      { marker: '\telse if (!stop && hold.resumeMotion) {', replacement: `\telse if (!stop && hold.resumeMotion) {${log('{ kind: "syncResume" }')}` },
    ],
  },
  {
    probe: 'gpu-runtime', file: 'packages/react/src/gpu/surfaceDom.ts', served: true,
    edits: [
      { marker: 'refs.lastPaint = src.paintCount();', replacement: `refs.lastPaint = src.paintCount();${log('{ kind: "upload", read: paint?.read }')}` },
    ],
  },
]

