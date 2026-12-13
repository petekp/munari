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
  'hold-motion-running': {
    about: 'the hold leaves the motion in the element running, so the landing shows it where it ran on to, not where the copy showed it',
    cases: /^hold motion /,
  },
  'hold-motion-unrewound': {
    about: "the hold stops the motion at the hold's own pose, so the landing shows it ahead of the older copy the scene drew",
    cases: /^hold motion /,
  },
  'hold-motion-unshifted': {
    about: "a later hold rewinds to the copy's read time on a clock the earlier hold delayed, so the second landing shows the motion behind the copy",
    cases: /^hold motion /,
  },
  'copy-motion-read-late': {
    about: 'a sliced copy build reads each animated element when its slice reaches it, so the copy shows its last bar ahead of its first',
    cases: /^hold motion /,
  },
  'hold-motion-unfollowed': {
    about: 'a copy read before the hold and uploaded during it leaves the stopped motion at the older copy\'s pose, so the landing stands behind what the scene drew',
    cases: /^hold motion snapdom /,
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
        marker: 'if (shown) setBehind(true);',
        replacement: '',
        when: when('behind-unreported'),
      },
      {
        marker: 'onCopy(copied);\n\t\t\tsetBehind(false);',
        replacement: 'onCopy(copied);',
        when: when('behind-kept'),
      },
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
        marker: 'return poseTimeAfterStops(shown.readAt, stops);',
        replacement: 'return shown.readAt;',
        when: when('hold-motion-unshifted'),
      },
      {
        marker: 'stopped.motion.moveTo(stopped.at);',
        replacement: '',
        when: when('hold-motion-unfollowed'),
      },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/primitives/elementCopyMotion.ts',
    served: true,
    edits: [{
      marker: 'for (const animation of runningAnimations(element)) {',
      replacement: 'for (const animation of []) {',
      when: when('copy-motion-read-late'),
    }],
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
        marker: 'rewindMotion(root, at);\n\tconst held = holdMotion(root);',
        replacement: 'const held = holdMotion(root);',
        when: when('hold-motion-unrewound'),
      },
      {
        marker: 'const held = holdMotion(root);\n\tlet pose = at;',
        replacement: 'const held = [];\n\tlet pose = at;',
        when: when('hold-motion-running'),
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
        marker: 'surface.pageHeld = true;\n\t\t\t\tsurface.syncDomHold();\n\t\t\t\treleasePageResources();',
        replacement: 'releasePageResources();',
        when: when('loss-keeps-hold'),
      },
    ],
  },
]
