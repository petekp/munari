// gate:gpu source patches — the served edits that make each deliberate fault
// of an exclusive ElementSurface's hold on its element (decisions.md #125)
// and of how an ElementSurface follows its element (decisions.md #124).
// A run with GPU_RUNTIME_FAULT=<name> runs only the hold and tracking cases,
// and must see every case the fault names fail, on both engines at scale 1
// and 2 and in a Chrome without CanvasDrawElement, while the others pass.
// Each named case must fail with the failure the fault's `fails` pattern
// matches: a case that fails for another reason, such as a setup step or a
// different broken check, is not evidence that the check caught the fault.
// The last patch serves the frame pacing fault `three-in-flight` when
// FRAME_PACING_FAULT names it (framePacingFaults.mjs).

export const faults = {
  'hold-undrawn': {
    about: 'an exclusive ElementSurface hides its element before any copy drew',
    cases: /^hold (land|detach|loss|transition|mixed-build) |^hold motion (native|snapdom) /,
    fails: /the form was hidden while the Surface presented .*, before the scene drew its copy|the form stayed held after landing/,
  },
  'hold-reachable': {
    about: 'the hold leaves the element visible and not inert, so a click at it reaches the element under the copy',
    cases: /^hold (land|detach|loss|transition|visible-child) /,
    fails: /a click where the held form stands reached it|of the form's pixels still show where the held form stands/,
  },
  'restore-inexact': {
    about: "a release drops the author's aria-hidden instead of giving it back",
    cases: /^hold (land|detach|loss) /,
    fails: /the release did not give back the form's own state/,
  },
  'detach-keeps-hold': {
    about: 'an ElementSurface removed in the scene leaves its element hidden',
    cases: /^hold detach |^element (swap|unset) /,
    fails: /the form stayed held after the detach|the form stayed held after the ElementSurface left it/,
  },
  'loss-keeps-hold': {
    about: 'a lost renderer does not give the page back, so the element stays hidden',
    cases: /^hold loss /,
    fails: /the form stayed held after the loss/,
  },
  'transition-shown': {
    about: "the hold waits out the element's visibility transition, so the page shows it under the copy",
    cases: /^hold transition /,
    fails: /the form still computed visibility visible once held/,
  },
  'release-transition-shown': {
    about: "the release waits out the element's visibility transition, so the released element stays hidden",
    cases: /^hold transition /,
    fails: /the released form still computed visibility hidden/,
  },
  'hold-transition-rebuilds': {
    about: "the hold's own visibility transitions count as content changes, so the copy rebuilds while nothing in the element changed",
    cases: /^hold transition /,
    fails: /the held copy rebuilt though the form did not change/,
  },
  'hold-opaque': {
    about: 'the hold hides the element by visibility alone, so a descendant styled visibility: visible shows where the element stands',
    cases: /^hold visible-child /,
    fails: /of the form's pixels still show where the held form stands/,
  },
  'focus-look-dropped': {
    about: 'a copy rebuilt during a hold reads the held content as blurred, so the focus ring the hold moved off is gone',
    cases: /^hold focus-rebuild /,
    fails: /the copy rebuilt during the hold differs from the focused copy/,
  },
  'hold-build-mixed': {
    about: 'a copy build running as the hold blurs the element reads its first slices focused and the rest blurred, and the scene shows that copy',
    cases: /^hold mixed-build /,
    fails: /the scene drew the first focus bar without the last/,
  },
  'hold-motion-running': {
    about: 'the hold leaves the motion in the element running, so the landing shows it where it ran on to, not where the copy showed it',
    cases: /^hold motion(-ends)? /,
    fails: /left the page's bar running|the held bar stood .* from where that frame drew it|the stop left the finite animation .*, not paused at the end the copy read/,
  },
  'hold-follow-ahead-only': {
    about: 'a held motion follows a drawn copy only forward in time, so a refreshed copy that read the stopped, older pose leaves the motion at the newer one the scene no longer shows',
    cases: /^hold motion (native|snapdom) /,
    fails: /landing \d put the bar .* from where the scene drew it/,
  },
  'hold-copies-renumbered': {
    about: "the copy history keeps the landed source's read numbers, which the next lift's source counts again from 1, so its hold finds no copy, or an older one, and leaves the motion running or stops it at the wrong pose",
    // The first-upload case passed under this fault on m2 at DPR 1 and 2
    // (2026-12-14), so it is not named.
    cases: /^hold motion (?!first-upload )/,
    fails: /left the page's bar running|landing \d put the bar .* from where the scene drew it/,
  },
  'hold-motion-unfollowed': {
    about: 'a copy read before the hold and uploaded during it leaves the stopped motion at the older copy\'s pose, so the landing stands behind what the scene drew',
    cases: /^hold motion /,
    fails: /landing \d put the bar .* from where the scene drew it|the held bar stood .* from where that frame drew it/,
  },
  'hold-follow-second-upload': {
    about: "a held motion follows a native paint only on its second upload, so a landing in the frame after the first upload's draw shows the motion one copy behind what the scene drew",
    cases: /^hold motion first-upload /,
    fails: /the held bar stood .* from where that frame drew it/,
  },
  'hold-release-plays': {
    about: 'the release calls play() on every held animation, which starts one the hold stopped at its end over from its start, and throws for a reversed one with no end',
    cases: /^hold motion-ends /,
    fails: /two frames after the release the finite animation was .*, not finished where the copy showed it/,
  },
  'copy-poses-running-only': {
    about: 'a copy records the poses of running animations only, so a copy read during the hold, before an upload moved the stopped motion to a newer copy, leaves the landing at the newer pose and not the older one the scene drew',
    cases: /^hold motion (native|snapdom) |^hold motion-ends native /,
    fails: /landing \d put the bar .* from where the scene drew it|the stop left the finite animation .*, not paused at the end the copy read/,
  },
  'idle-poll': {
    about: 'the copy follower checks the element on every frame instead of waiting for an observer, so a page at rest keeps waking',
    cases: /^idle /,
    fails: /the page at rest ran animation-frame callbacks/,
  },
  'resize-unfollowed': {
    about: "the copy follower stops observing the element's size, so a copy keeps the size it was built at",
    cases: /^resize /,
    fails: /the copy that followed the resize differs from a copy built at the grown size/,
  },
  'first-copy-rebuilt': {
    about: "the copy follower starts its first build at once, so the size observer's first report, which comes after it started, builds the unchanged element again",
    cases: /^lag /,
    fails: /the grid's first copy was built again though nothing changed it/,
  },
  'behind-unreported': {
    about: 'a build the page restarts does not mark the copy on show as behind, so the status never says it lags',
    cases: /^lag /,
    fails: /copyBehind was never raised while the grid changed/,
  },
  'behind-kept': {
    about: 'a finished copy does not clear copyBehind, so the status says the copy lags after it caught up',
    cases: /^lag /,
    fails: /copyBehind stayed raised after the grid stopped changing/,
  },
  'behind-drops-copy': {
    about: 'an ElementSurface whose copy is behind goes back to the page instead of keeping the last copy in the scene',
    cases: /^lag (native|snapdom) /,
    fails: /the copy left the scene while it was behind/,
  },
  'restored-writes-counted': {
    about: "the copy build and its follower count attribute writes that a batch restores as page changes, so the lift's React commit, which rewrites a field's name and type to the values they had, restarts the build in progress, which then reads the page the hold stopped",
    cases: /^hold motion first-upload native |^hold mixed-build /,
    fails: /the frame of the first upload drew the bar .* from where the hold stood it|the copy fell behind between the focus and the hold, though only the focus changed the form/,
  },
  'hold-restarts-build': {
    about: "the hold's own writes on the element count as a page change, so a build in progress when the hold goes on starts over and reports the copy behind",
    cases: /^hold motion (native|snapdom|first-upload native) /,
    fails: /the frame of the first upload drew the bar .* from where the hold stood it|the lift's copy read the bar .* from the stopped pose during hold \d, too near/,
  },
  'follower-control-state-unread': {
    about: "the copy follower takes the form's controls as unchanged, so a controlled checkbox toggled from outside the form, which React commits by writing the input's name away and back, leaves the copy as it was",
    cases: /^checkbox (native|snapdom) /,
    fails: /no copy followed the checkbox toggled from outside the form/,
  },
  'follower-control-state-stale': {
    about: "the copy follower keeps comparing with the controls as they were at its start, so a controlled checkbox toggled and then toggled back, which React commits by writing the input's name away and back, matches that state and leaves the copy checked",
    cases: /^checkbox (native|snapdom) /,
    fails: /no copy followed the checkbox toggled back/,
  },
  'build-control-state-unread': {
    about: "the copy build takes the form's controls as unchanged, so a build that read a bar showing a checkbox goes on after the checkbox toggles, and its copy shows the bar unchecked beside a checked box",
    cases: /^checkbox mid-build /,
    fails: /the build that read the bar unchecked kept on after the checkbox toggled/,
  },
  'element-kept': {
    about: 'ElementSurface keeps one Surface across elements, so pointing it at another element after a draw leaves the old copy on the canvas while the page shows the old element',
    cases: /^element swap /,
    fails: /the canvas did not draw between the element change after a frame's draw and the next paint/,
  },
  'unregister-undrawn': {
    about: 'an unmounted Surface leaves the canvas only at its next frame, so the paint that gives the page its element back still draws the copy',
    cases: /^element (swap|unset) /,
    fails: /the canvas did not draw between the element change after a frame's draw and the next paint/,
  },
  'capture-behind-unwired': {
    about: "useElementCapture does not pass the follower's copyBehind to its status",
    cases: /^lag capture /,
    fails: /copyBehind was never raised while the grid changed/,
  },
}

import { buildYieldShown, copyArrivalDelayed, copyQueueShown, landedTeardownDeferred } from './fixtureHooks.mjs'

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
      {
        marker: 'frame = requestAnimationFrame(() => {\n\t\tconst channel = new MessageChannel();',
        replacement: 'void update();\n\tif (false) requestAnimationFrame(() => {\n\t\tconst channel = new MessageChannel();',
        when: when('first-copy-rebuilt'),
      },
      {
        marker: 'const changes = withoutRestoredWrites(',
        replacement: 'const changes = ((records) => records)(',
        when: when('restored-writes-counted'),
      },
      {
        marker: 'records, controlsUnchanged)',
        replacement: 'records, () => true)',
        when: when('follower-control-state-unread'),
      },
      {
        marker: '\n\t\tcontrolsUnchanged = controlsUnchangedSince(element);',
        replacement: '',
        when: when('follower-control-state-stale'),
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
        marker: 'const changes = withoutRestoredWrites(',
        replacement: 'const changes = ((records) => records)(',
        when: when('restored-writes-counted'),
      },
      {
        marker: 'records, unchanged)',
        replacement: 'records, () => true)',
        when: when('build-control-state-unread'),
      },
      {
        marker: '.some((record) => !isPageHoldWrite(record));',
        replacement: '.length > 0;',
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
      ...buildYieldShown,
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
      {
        marker: 'if (!stopped || read === stopped.read) return;',
        replacement: 'if (!stopped || read === stopped.read || surface.gpu.upload.extraUploads > 0) return;',
        when: when('hold-follow-second-upload'),
      },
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
    edits: [landedTeardownDeferred],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/core/src/transfer/framesInFlight.ts',
    served: true,
    edits: [
      {
        marker: 'export const MAX_FRAMES_IN_FLIGHT = 2',
        replacement: 'export const MAX_FRAMES_IN_FLIGHT = 3',
        when: (context) => context.framePacingFault === 'three-in-flight',
      },
    ],
  },
]
