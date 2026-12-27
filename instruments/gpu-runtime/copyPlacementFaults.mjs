// Copy placement faults — the served edits that break the first-copy cases
// (elementSurfaceFirstCopy.mjs) and the turned-down cases
// (elementSurfaceTurnedDown.mjs), spread into sourcePatches.mjs with every
// other gate:gpu fault. `first-copy-rebuilt` also breaks the grid's lag
// cases (copyLagCheck.mjs).

const when = name => context => context.fault === name

export const copyPlacementFaults = {
  'first-copy-rebuilt': {
    about: "the copy follower starts its first build as the copy code arrives, so the size observer's first report, which comes after it started, builds the unchanged element again",
    cases: /^lag |^first-copy /,
    fails: /the grid's first copy was built again though nothing changed it|the unchanged form was built again/,
  },
  'ready-rebuilds-copy': {
    about: 'the canvas coming ready builds the copy again, though the copy built before it reads only the page',
    cases: /^first-copy /,
    fails: /the unchanged form was built again/,
  },
  'loss-rebuilds-copy': {
    about: 'a canvas coming ready after a renderer loss builds the copy again, though the page did not change',
    cases: /^first-copy /,
    fails: /the renderer loss built the copy again/,
  },
  'loss-drops-copy': {
    about: 'the copy is gone after a renderer loss and nothing builds it again, so the new canvas draws an empty copy',
    cases: /^first-copy /,
    fails: /after the renderer loss the canvas drew/,
  },
  'ready-skips-retry': {
    about: 'a canvas coming ready leaves a copy a placement refusal turned down unbuilt, so the Surface stays refused',
    cases: /^turned-down /,
    fails: /did not build the copy a placement refusal turned down/,
  },
  'ready-publishes-turned-down': {
    about: 'a canvas coming ready lifts the refusal that turned a build down before that build lands, so the scene draws a copy behind the page',
    cases: /^turned-down /,
    fails: /lifted the refusal before the turned-down build landed/,
  },
  'ready-publishes-retry': {
    about: 'a canvas coming ready while a turned-down copy is built again publishes the old copy as drawable before the new one lands',
    cases: /^turned-down /,
    fails: /published the old copy while the build it turned down ran again/,
  },
  'admit-forgets-refusal': {
    about: 'a build admitted after a refusal that came as a copy landed does not keep that refusal standing, so a canvas coming ready lifts it onto the old copy',
    cases: /^turned-down /,
    fails: /lifted the landing refusal onto the old copy while a new build ran/,
  },
  'follower-forgets-turn-down': {
    about: 'the copy follower treats the copy on show as current after a turn-down, so a hold\'s blur measures the focus look against a copy older than the page',
    cases: /^turned-down /,
    fails: /measured the focus look against that older copy/,
  },
  'measurement-asks-admit': {
    about: 'a blurred read that only measures the focus look asks the binding to admit it, so an ElementSurface takes it for a build and keeps its refusal through a renderer loss',
    cases: /^turned-down /,
    fails: /left the landing refusal standing on a current copy/,
  },
  'copy-skips-placement': {
    about: 'a copy that lands is drawn without asking the canvas whether it can place it',
    cases: /^turned-down /,
    fails: /a copy that landed under a rotated ancestor was drawn/,
  },
}

const ELEMENT_SURFACE_COPY = 'packages/react/src/gpu/elementSurfaceCopy.ts'
const ELEMENT_COPY_FOLLOW = 'packages/react/src/primitives/elementCopyFollow.ts'
const READY = 'const stopReady = host.onReady(() => {'
const TURNED_DOWN_AT_READY = 'if (standingRefusal === "turned-down") {\n\t\t\tfollowing.refresh();'

export const copyPlacementPatches = [
  {
    probe: 'gpu-runtime',
    file: ELEMENT_SURFACE_COPY,
    served: true,
    edits: [
      { marker: READY, replacement: `${READY}\n\t\tfollowing.refresh();`, when: when('ready-rebuilds-copy') },
      { marker: READY, replacement: `let readiesBeforeRebuild = 0;\n${READY}\n\t\tif (readiesBeforeRebuild++ > 0) following.refresh();`, when: when('loss-rebuilds-copy') },
      { marker: READY, replacement: `let readiesBeforeDrop = 0;\n${READY}\n\t\tif (readiesBeforeDrop++ > 0) wrapper.replaceChildren();`, when: when('loss-drops-copy') },
      { marker: TURNED_DOWN_AT_READY, replacement: 'if (standingRefusal === "turned-down") {', when: when('ready-skips-retry') },
      { marker: 'if (standingRefusal === "turned-down") {', replacement: 'if (standingRefusal === "turned-down") {\n\t\t\tpublish();', when: when('ready-publishes-turned-down') },
      { marker: 'if (standingRefusal === "rebuilding") return;', replacement: '', when: when('ready-publishes-retry') },
      { marker: 'if (standingRefusal) standingRefusal = "rebuilding";', replacement: 'if (standingRefusal && standingRefusal !== "refused") standingRefusal = "rebuilding";', when: when('admit-forgets-refusal') },
      { marker: 'copyState = null;', replacement: 'copyState = null;\n\t\t\tconst askPlacement = () => {};', when: when('copy-skips-placement') },
    ],
  },
  {
    probe: 'gpu-runtime',
    file: ELEMENT_COPY_FOLLOW,
    served: true,
    edits: [
      { marker: '!turnedDown && !frame', replacement: '!frame', when: when('follower-forgets-turn-down') },
      { marker: 'if (!blurredRead && !admitted()) return;', replacement: 'if (!admitted()) return;', when: when('measurement-asks-admit') },
      {
        marker: 'frame = requestAnimationFrame(() => {\n\t\tconst channel = new MessageChannel();',
        replacement: 'void copyCode.settled().then(() => {\n\t\tvoid update();\n\t\tresize.unobserve(element);\n\t\tresize.observe(element);\n\t});\n\tif (false) requestAnimationFrame(() => {\n\t\tconst channel = new MessageChannel();',
        when: when('first-copy-rebuilt'),
      },
    ],
  },
]
