// gate:gpu source patches — the served edits that make each deliberate fault
// of an exclusive ElementSurface's hold on its element (decisions.md #125)
// and of how an ElementSurface follows its element (decisions.md #124).
// A run with GPU_RUNTIME_FAULT=<name> runs only the hold and tracking cases,
// and must see every case the fault names fail, on both engines at scale 1
// and 2 and in a Chrome without CanvasDrawElement, while the others pass.

export const faults = {
  'hold-undrawn': {
    about: 'an exclusive ElementSurface hides its element before any copy drew',
    cases: /^hold (land|detach|loss|transition) /,
  },
  'hold-reachable': {
    about: 'the hold leaves the element visible and not inert, so a click at it reaches the element under the copy',
    cases: /^hold (land|detach|loss|transition|visible-child) /,
  },
  'restore-inexact': {
    about: "a release drops the author's aria-hidden instead of giving it back",
    cases: /^hold (land|detach|loss) /,
  },
  'detach-keeps-hold': {
    about: 'an ElementSurface removed in the scene leaves its element hidden',
    cases: /^hold detach /,
  },
  'loss-keeps-hold': {
    about: 'a lost renderer does not give the page back, so the element stays hidden',
    cases: /^hold loss /,
  },
  'transition-shown': {
    about: "the hold waits out the element's visibility transition, so the page shows it under the copy",
    cases: /^hold transition /,
  },
  'release-transition-shown': {
    about: "the release waits out the element's visibility transition, so the released element stays hidden",
    cases: /^hold transition /,
  },
  'hold-transition-rebuilds': {
    about: "the hold's own visibility transitions count as content changes, so the copy rebuilds while nothing in the element changed",
    cases: /^hold transition /,
  },
  'hold-opaque': {
    about: 'the hold hides the element by visibility alone, so a descendant styled visibility: visible shows where the element stands',
    cases: /^hold visible-child /,
  },
  'focus-look-dropped': {
    about: 'a copy rebuilt during a hold reads the held content as blurred, so the focus ring the hold moved off is gone',
    cases: /^hold focus-rebuild /,
  },
  'hold-build-mixed': {
    about: 'a copy build running as the hold blurs the element reads its first slices focused and the rest blurred, and the scene shows that copy',
    cases: /^hold mixed-build /,
  },
  'hold-motion-running': {
    about: 'the hold leaves the motion in the element running, so the landing shows it where it ran on to, not where the copy showed it',
    cases: /^hold motion /,
  },
  'hold-follow-ahead-only': {
    about: 'a held motion follows a drawn copy only forward in time, so a refreshed copy that read the stopped, older pose leaves the motion at the newer one the scene no longer shows',
    // Only native's lift copy reads the page before the stop: snapdom's hold
    // begins about 1.9 s after its lift, and every copy it shows read the
    // stopped pose (CI run 49255998799, 2026-12-14).
    cases: /^hold motion native /,
  },
  'hold-copies-renumbered': {
    about: "the copy history keeps the landed source's read numbers, which the next lift's source counts again from 1, so its hold finds no copy, or an older one, and leaves the motion running or stops it at the wrong pose",
    cases: /^hold motion /,
  },
  'hold-motion-unfollowed': {
    about: 'a copy read before the hold and uploaded during it leaves the stopped motion at the older copy\'s pose, so the landing stands behind what the scene drew',
    cases: /^hold motion /,
  },
  'hold-release-plays': {
    about: 'the release calls play() on every held animation, which starts one the hold stopped at its end over from its start, and throws for a reversed one with no end',
    cases: /^hold motion-ends /,
  },
  'copy-poses-running-only': {
    about: 'a copy records the poses of running animations only, so a copy read during the hold, before an upload moved the stopped motion to a newer copy, leaves the landing at the newer pose and not the older one the scene drew',
    cases: /^hold motion native /,
  },
  'idle-poll': {
    about: 'the copy follower checks the element on every frame instead of waiting for an observer, so a page at rest keeps waking',
    cases: /^idle /,
  },
  'resize-unfollowed': {
    about: "the copy follower stops observing the element's size, so a copy keeps the size it was built at",
    cases: /^resize /,
  },
  'behind-unreported': {
    about: 'a build the page restarts does not mark the copy on show as behind, so the status never says it lags',
    cases: /^lag /,
  },
  'behind-kept': {
    about: 'a finished copy does not clear copyBehind, so the status says the copy lags after it caught up',
    cases: /^lag /,
  },
  'behind-drops-copy': {
    about: 'an ElementSurface whose copy is behind goes back to the page instead of keeping the last copy in the scene',
    cases: /^lag (native|snapdom) /,
  },
  'hold-restarts-build': {
    about: "the hold's own writes on the element count as a page change, so a build in progress when the hold goes on starts over and reports the copy behind",
    cases: /^lag (native|snapdom) /,
  },
  'element-kept': {
    about: 'ElementSurface keeps one Surface across elements, so pointing it at another element after a draw leaves the old copy on the canvas while the page shows the old element',
    cases: /^element swap /,
  },
  'unregister-undrawn': {
    about: 'an unmounted Surface leaves the canvas only at its next frame, so the paint that gives the page its element back still draws the copy',
    cases: /^element (swap|unset) /,
  },
  'capture-behind-unwired': {
    about: "useElementCapture does not pass the follower's copyBehind to its status",
    cases: /^lag capture /,
  },
}

const when = name => context => context.fault === name

// The gate's hold motion case defers a landed Surface's teardown through
// the fixture (elementSurfaceProof.deferTeardown); every other page has no
// proof and tears down as it would.
const landedTeardownDeferred = {
  marker: 'if (idle()) surface.teardown();',
  replacement: 'if (idle()) (globalThis.elementSurfaceProof?.deferTeardown ?? ((teardown) => teardown()))(() => { if (idle()) surface.teardown(); });',
}

// The gate's hold motion case delays each copy's arrival through the fixture
// (elementSurfaceProof.delayCopy) while it asks, so a build queued behind
// another reads the page before the first copy arrives and arrives well after
// it; every other page takes each copy at once. copyQueued() says whether the
// follower still has a frame asked for, a build running or one queued.
const copyArrivalDelayed = {
  marker: 'if (building === build) building = null;\n\t\t\tshow(copied);',
  replacement: 'if (building === build) building = null;\n\t\t\t(globalThis.elementSurfaceProof?.delayCopy ?? ((arrive) => arrive()))(() => show(copied));',
}
const copyQueueShown = {
  marker: '\tconst schedule = () => {\n\t\tif (alive && !frame) frame = requestAnimationFrame(() => void update());\n\t};',
  replacement: '\tconst schedule = () => {\n\t\tif (alive && !frame) frame = requestAnimationFrame(() => void update());\n\t};\n\tif (globalThis.elementSurfaceProof) globalThis.elementSurfaceProof.copyQueued = () => frame !== 0 || building !== null || again;',
}

// Diagnostic: the hold motion trace (elementSurfaceProof.trace), recorded only while the case sets tracing.
const traced = (kind, data = '{}') => `globalThis.elementSurfaceProof?.trace?.("${kind}", ${data});`

export const sourcePatches = [
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/primitives/elementCopyFollow.ts',
    served: true,
    edits: [
      {
        marker: 'heldFocus.look = copying.focusLookBetween(heldFocus.focused, blurred.looks);',
        replacement: 'heldFocus.look = new Map();',
        when: when('focus-look-dropped'),
      },
      {
        marker: 'resize.observe(element);',
        replacement: 'const poll = () => { if (alive) requestAnimationFrame(poll); };\n\trequestAnimationFrame(poll);\n\tresize.observe(element);',
        when: when('idle-poll'),
      },
      {
        marker: 'resize.observe(element);',
        replacement: '',
        when: when('resize-unfollowed'),
      },
      {
        marker: 'building.abort();\n\t\t\tagain ||= blurred || !buildingBlurred;',
        replacement: '',
        when: when('hold-build-mixed'),
      },
      {
        marker: 'if (shown) setBehind(true);',
        replacement: '',
        when: when('behind-unreported'),
      },
      {
        marker: 'onCopy(copied);\n\t\tsetBehind(false);',
        replacement: 'onCopy(copied);',
        when: when('behind-kept'),
      },
      copyArrivalDelayed,
      copyQueueShown,
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/primitives/elementCopy.ts',
    served: true,
    edits: [
      {
        marker: 'watch?.takeRecords().some(changesContent)',
        replacement: 'watch?.takeRecords().length',
        when: when('hold-restarts-build'),
      },
      {
        marker: 'document.activeElement !== focus || ',
        replacement: '',
        when: when('hold-build-mixed'),
      },
      {
        marker: 'else changed = true;',
        replacement: '',
        when: when('hold-build-mixed'),
      },
      {
        marker: 'if (records.some(changesContent)) changed = true;',
        replacement: 'changed = true;',
        when: when('hold-restarts-build'),
      },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/elementSurfaceCopy.ts',
    served: true,
    edits: [
      {
        marker: 'copy.behind = behind;',
        replacement: 'copy.behind = behind;\n\t\t\tif (behind) copy.refusal = "preparing";',
        when: when('behind-drops-copy'),
      },
      {
        marker: 'const shown = copy.boxes.at(read);',
        replacement: 'const shown = [copy.boxes.at(read)].find((box) => box && element.getAnimations({ subtree: true }).every((animation) => !box.motion.has(animation) || box.motion.get(animation) >= Number(animation.currentTime)));',
        when: when('hold-follow-ahead-only'),
      },
      {
        marker: 'if (shown) stopped.motion.moveTo(shown.motion);',
        replacement: '',
        when: when('hold-motion-unfollowed'),
      },

      { marker: 'stopped = held;', replacement: `stopped = held; ${traced('stop', '{ read, poses: shown.motion }')}` },
      { marker: 'held.motion.resume();', replacement: `${traced('resume', '{ read: held.read }')} held.motion.resume();` },
      { marker: 'stopped.read = read;', replacement: `stopped.read = read; ${traced('follow', '{ read, poses: copy.boxes.at(read)?.motion }')}` },
      { marker: 'copy.boxes.set(source?.nextRead() ?? 0,', replacement: `${traced('copy', '{ read: source?.nextRead() ?? 0, uploaded: surface.gpu.tex?.uploadedRead() ?? -1, source: Boolean(source), poses: copied.motion }')} copy.boxes.set(source?.nextRead() ?? 0,` },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/ElementSurface.tsx',
    served: true,
    edits: [{
      marker: '\t\t...props\n\t}, keyOf(element), false, {',
      replacement: '\t\t...props\n\t}, undefined, false, {',
      when: when('element-kept'),
    }],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/host.ts',
    served: true,
    edits: [{
      marker: 'if (onDrawBeforePaint) onDrawBeforePaint();\n\t\t\t\telse host.invalidate();',
      replacement: 'host.invalidate();',
      when: when('unregister-undrawn'),
    }],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/primitives/elementCapture.tsx',
    served: true,
    edits: [{
      marker: 'setCaptureCopyBehind(capture, behind)',
      replacement: 'void behind',
      when: when('capture-behind-unwired'),
    }],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/surfaceDomHold.ts',
    served: true,
    edits: [{
      marker: 'const hidePage = Boolean(params.exclusive && !params.pageHeld);',
      replacement: 'const hidePage = Boolean(params.exclusive);',
      when: when('hold-undrawn'),
    }],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/core/src/paint/motionHold.ts',
    served: true,
    edits: [
      {
        marker: 'const held = holdMotion(root);\n\tconst moveTo',
        replacement: 'const held = [];\n\tconst moveTo',
        when: when('hold-motion-running'),
      },
      {
        marker: 'if (animation.timeline !== timeline || animation.currentTime === null) continue;',
        replacement: 'if (animation.playState !== "running" || animation.timeline !== timeline || animation.currentTime === null) continue;',
        when: when('copy-poses-running-only'),
      },
      {
        marker: 'if (animation.playState === "paused") unpauseAtPose(animation);',
        replacement: 'if (animation.playState === "paused") animation.play();',
        when: when('hold-release-plays'),
      },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/core/src/paint/holdTransitions.ts',
    served: true,
    edits: [{
      marker: 'if (property === "visibility" || HOLD_TRANSITIONS.has(property) && target === element) animation.finish();',
      replacement: '',
      when: when('transition-shown'),
    }],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/core/src/paint/pageHold.ts',
    served: true,
    edits: [
      {
        marker: 'if (!("propertyName" in event) || !(event.target instanceof Element)) return false;',
        replacement: 'return false;',
        when: when('hold-transition-rebuilds'),
      },
      {
        marker: 'content: [["visibility", "hidden"], ["opacity", HIDDEN_OPACITY]],',
        replacement: 'content: [],',
        when: when('hold-reachable'),
      },
      {
        marker: 'const HIDDEN_OPACITY = "0";',
        replacement: 'const HIDDEN_OPACITY = "1";',
        when: when('hold-opaque'),
      },
      {
        marker: 'element.inert = true;',
        replacement: '',
        when: when('hold-reachable'),
      },
      {
        marker: 'else element.setAttribute("aria-hidden", state.ariaHidden);',
        replacement: 'else element.removeAttribute("aria-hidden");',
        when: when('restore-inexact'),
      },
      {
        marker: 'element.removeAttribute(HELD_PAGE_ATTRIBUTE);\n\tsettle(element);',
        replacement: 'element.removeAttribute(HELD_PAGE_ATTRIBUTE);\n\tremember(element);',
        when: when('release-transition-shown'),
      },
      { marker: 'if (stop && !hold.resumeMotion) hold.resumeMotion = stop();', replacement: `${traced('syncMotion', '{ stop: Boolean(stop), stopped: Boolean(hold.resumeMotion) }')} if (stop && !hold.resumeMotion) hold.resumeMotion = stop();` },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/surfaceRuntime.ts',
    served: true,
    edits: [
      {
        marker: 'releaseHeldPage(surface.hold);',
        replacement: '',
        when: when('detach-keeps-hold'),
      },
      {
        marker: 'surface.copy?.boxes.restart();',
        replacement: '',
        when: when('hold-copies-renumbered'),
      },
      landedTeardownDeferred,
      { marker: 'const wake = host.claimWork();', replacement: `${traced('paint', '{ count: source.paintCount() }')} const wake = host.claimWork();` },
      { marker: 'surface.gpu.upload.extraUploads = 0;', replacement: `surface.gpu.upload.extraUploads = 0; ${traced('source')}` },
      {
        marker: 'surface.pageHeld = true;\n\t\t\t\tsurface.syncDomHold();\n\t\t\t\treleasePageResources();',
        replacement: 'releasePageResources();',
        when: when('loss-keeps-hold'),
      },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/surfaceTick.ts',
    served: true,
    edits: [
      landedTeardownDeferred,
      { marker: 'if (drawsColor) followDrawnCopy(surface);', replacement: `${traced('draw', '{ color: drawsColor, read: tex.uploadedRead(), extra: surface.gpu.upload.extraUploads, poses: surface.copy?.boxes.at(tex.uploadedRead())?.motion }')} if (drawsColor) followDrawnCopy(surface);` },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/surfaceDom.ts',
    served: true,
    edits: [
      { marker: 'refs.extraUploads = src.drawTrailsPaint ? 1 : 0;', replacement: `refs.extraUploads = src.drawTrailsPaint ? 1 : 0; ${traced('upload', '{ read: paint?.read, first: true }')}` },
      { marker: 'refs.extraUploads -= 1;', replacement: `refs.extraUploads -= 1; ${traced('upload', '{ read: paint?.read, first: false }')}` },
    ],
  },
]
