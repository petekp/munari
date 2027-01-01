// gate:gpu source patches — the served edits that make each deliberate fault
// of an exclusive ElementSurface's hold on its element (decisions.md #125)
// and of how an ElementSurface follows its element (decisions.md #124).
// A run with GPU_RUNTIME_FAULT=<name> runs only the hold, tracking and
// removal site cases the fault names, and must see every one of them fail.
// Each named case must fail with the failure the fault's `fails` pattern
// matches: a case that fails for another reason, such as a setup step or a
// different broken check, is not evidence that the check caught the fault.
// The last patch serves the frame pacing fault `three-in-flight` when
// FRAME_PACING_FAULT names it (framePacingFaults.mjs). `gpuRuntimeFaults.mjs`
// lists the faults.

import { copyPlacementPatches } from './copyPlacementFaults.mjs'
import { copyReachPatches } from './copyReachFaults.mjs'
import { buildRestartCounted, buildYieldShown, copyArrivalDelayed, copyQueueShown, focusLookMeasured, landedTeardownDeferred } from './fixtureHooks.mjs'
import { removalSitesPatches } from './removalSitesFaults.mjs'

export { faults } from './gpuRuntimeFaults.mjs'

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
        when: context => context.fault === 'behind-unreported' || context.fault === 'behind-only-on-restart',
      },
      {
        marker: 'onRestart: blurredRead ? undefined : () => {\n\t\t\t\t\tchangedSinceRead = false;',
        replacement: 'onRestart: blurredRead ? undefined : () => {\n\t\t\t\t\tchangedSinceRead = false;\n\t\t\t\t\tif (shown) setBehind(true);',
        when: when('behind-only-on-restart'),
      },
      {
        marker: 'onCopy(copied);\n\t\tsetBehind(changedSinceRead);',
        replacement: 'onCopy(copied);',
        when: when('behind-kept'),
      },
      {
        marker: 'const changes = withoutRestoredWrites(',
        replacement: 'const changes = ((records) => records)(',
        when: when('restored-writes-counted'),
      },
      {
        marker: 'exclude), controlsUnchanged)',
        replacement: 'exclude), () => true)',
        when: when('follower-control-state-unread'),
      },
      {
        marker: '\n\t\tcontrolsUnchanged = controlsUnchangedSince(element);',
        replacement: '',
        when: when('follower-control-state-stale'),
      },
      copyArrivalDelayed,
      copyQueueShown,
      focusLookMeasured,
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
        marker: 'exclude), unchanged)',
        replacement: 'exclude), () => true)',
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
      buildRestartCounted,
    ],
  },
  {
    probe: 'gpu-runtime',
    file: 'packages/react/src/gpu/elementSurfaceCopy.ts',
    served: true,
    edits: [
      {
        marker: 'copyWait.follow(behind);',
        replacement: 'copyWait.follow(behind);\n\t\t\tif (behind) copy.refusal = "preparing";',
        when: when('behind-drops-copy'),
      },
      {
        marker: 'copyWait.land(firstRead);',
        replacement: '',
        when: when('behind-cleared-at-landing'),
      },
      {
        marker: 'liveRoot.replaceChildren();\n\t\tsurface.syncDomHold();',
        replacement: 'liveRoot.replaceChildren();',
        when: when('detach-keeps-hold'),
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
      marker: 'internal.drawBeforePaint();',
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
    file: 'packages/react/src/primitives/capture.tsx',
    served: true,
    edits: [{
      marker: 'if (model.owner === owner && source) model.copyWait.land(source.nextRead());',
      replacement: '',
      when: when('capture-behind-cleared-at-landing'),
    }],
  },
  ...copyReachPatches,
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
        marker: 'surface.enterPage();\n\t\t\t\tsurface.syncDomHold();\n\t\t\t\treleasePageResources();',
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
  ...copyPlacementPatches,
  ...removalSitesPatches,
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
