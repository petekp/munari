// gate:gpu source patches — the served edits that make each deliberate fault
// of an exclusive ElementSurface's hold on its element (decisions.md #124).
// A run with GPU_RUNTIME_FAULT=<name> runs only the hold cases, and must see
// every case the fault names fail, on both engines at scale 1 and 2 and in a
// Chrome without CanvasDrawElement, while the others pass.

export const faults = {
  'hold-undrawn': {
    about: 'an exclusive ElementSurface hides its element before any copy drew',
    cases: /^hold /,
  },
  'hold-reachable': {
    about: 'the hold leaves the element visible and not inert, so a click at it reaches the element under the copy',
    cases: /^hold /,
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
    about: "the hold's own visibility transitions count as content changes, so the native copy rebuilds every frame and never settles",
    cases: /^hold transition native /,
  },
}

const when = name => context => context.fault === name

export const sourcePatches = [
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
    file: 'packages/core/src/paint/pageHold.ts',
    served: true,
    edits: [
      {
        marker: 'if (event.propertyName !== "visibility" && event.propertyName !== "display") return false;',
        replacement: 'return false;',
        when: when('hold-transition-rebuilds'),
      },
      {
        marker: 'element.style.setProperty("visibility", "hidden", "important");\n\tif (hidesLayout(hold))',
        replacement: 'if (hidesLayout(hold))',
        when: when('hold-reachable'),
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
        marker: 'if (property === "visibility" || property === "display") animation.finish();',
        replacement: '',
        when: when('transition-shown'),
      },
      {
        marker: 'remember(element);\n\tsettleTransitions(element);\n\tconst focus = state.focus;',
        replacement: 'remember(element);\n\tconst focus = state.focus;',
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
