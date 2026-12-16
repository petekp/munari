// Lab-interactions source patches — the observation point detail-tuning.mjs
// serves into the ink field, and the lab served with one behavior broken
// under LAB_FAULT, so the case that catches each fault can be shown to fail
// (faults.mjs says which).
// sourcePatches.test.ts checks each marker against its file.
export const faults = {
  'one-flight': { about: 'a press on a card while another card is in the air lifts nothing, as when the board had a single flight' },
  'flat-stack': { about: 'airborne cards all fly at one depth, so the card the hand touched last can draw under another' },
  'outside-press-acts': { about: 'a press outside a floating card reaches what it pressed and leaves the card floating' },
  'outside-click-acts': { about: 'the click that follows a press outside a floating card reaches what it pressed' },
  'move-opens-early': { about: 'a Move that waits for landing cards opens its panel at once, while they are still in the air' },
  'second-move-reopens': { about: 'a second press on Move while its card flies home asks for the Move again instead of cancelling it' },
  'move-steals-focus': { about: 'a Move that waits for a landing opens and takes focus back even after Tab moved on' },
  'move-ignores-crumple': { about: 'a Move opens at once while another card crumples off the board' },
  'refusal-ignored': { about: 'a card the scene refuses keeps its flight, so its crumple never deletes it' },
  'move-snaps-home': { about: 'Move on a floating card hands it to the page at once instead of flying it home' },
  'flick-ignored': { about: 'a released card lands in the slot under the release point, whatever the throw' },
  'flick-aims-slot': { about: 'a thrown card takes its slot from where the throw carries it, so a downward flick lands below the hand' },
  'late-release-slows': { about: 'a release that trails the last move is read as the hand slowing down, so a flick loses most of its speed' },
  'touch-targets-off': { about: 'nav links and touch targets keep only their own box on a touch screen, 20 to 30 px tall' },
  'touch-targets-over-neighbours': { about: 'a touch target\'s 44 px hit area draws over its neighbours, so a link takes taps on the link above it' },
  'style-header-unwrapped': { about: 'the Style page\'s header nav keeps one line, so on a 320 px phone its last links sit past the viewport edge' },
  'surface-touch-action-ignored': { about: 'a touch drag on Surface content that allows no panning lets the browser pan, so it cancels the drag after a few pixels' },
  'surface-capture-off': { about: 'a Surface press does not capture the pointer, so a drag stops reaching the pressed control when it leaves the slab' },
  'surface-touch-blocks-scroll': { about: 'a touch press on Surface content that allows panning is held as if it allowed none, so a swipe on a dial label never scrolls the page' },
}

const when = (fault) => (context) => context.fault === fault

const touchTargetArea = "  :is(.m-link--nav, .m-touch-target)::after { content: ''; position: absolute; z-index: -1; inset: min(0px, (100% - 44px) / 2); }\n"

export const sourcePatches = [
  {
    probe: 'lab-interactions',
    file: 'packages/react/src/primitives/surface/surfacePointerCapture.ts',
    edits: [{ marker: '        captureRef.current = { release: captureR3fPointer(e), last: { face, uv } }\n', replacement: '', when: when('surface-capture-off') }],
  },
  {
    probe: 'lab-interactions',
    file: 'packages/react/src/primitives/surface/surfaceTouchAction.ts',
    edits: [{ marker: '    if (verdict !== false) return\n', replacement: '    return\n', when: when('surface-touch-action-ignored') }],
  },
  {
    probe: 'lab-interactions',
    file: 'packages/react/src/primitives/surface/surfaceTouchAction.ts',
    edits: [{ marker: '      if (disposed || allowed === TOUCH_AUTO) return\n', replacement: '      if (disposed) return\n      allowed = 0\n', when: when('surface-touch-blocks-scroll') }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/style/style.css',
    edits: [{ marker: '.style-header nav { display: flex; flex-wrap: wrap;', replacement: '.style-header nav { display: flex;', when: when('style-header-unwrapped') }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/components/system/system.css',
    edits: [{ marker: touchTargetArea, replacement: '', when: when('touch-targets-off') }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/components/system/system.css',
    edits: [{ marker: touchTargetArea, replacement: touchTargetArea.replace(' z-index: -1;', ''), when: when('touch-targets-over-neighbours') }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/refraction/refractionField.tsx',
    edits: [{
      marker: '  return rig\n',
      replacement: `  window.__inkFieldProof = {rig,config:cfg,stage:()=>[stageW,stageH]}
  return rig
`,
    }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/Flight.tsx',
    edits: [
      { marker: '      if (flights.has(id) || carry.current) return\n', replacement: '      if (flights.size > 0 || carry.current) return\n', when: when('one-flight') },
      { marker: "    if (f.mode !== 'home') f.mode = 'home'\n", replacement: '    land(f.id)\n', when: when('move-snaps-home') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightDriver.ts',
    edits: [
      { marker: '  const pz = f.plate.p.z + f.stackZ * Math.min(1, Math.max(0, f.plate.p.z / LIFT_Z))\n', replacement: '  const pz = f.plate.p.z\n', when: when('flat-stack') },
      { marker: '  if (e.clientX === f.releaseX && e.clientY === f.releaseY) {\n', replacement: '  if (false) {\n', when: when('late-release-slows') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightCarry.ts',
    edits: [
      { marker: '  return findDropTarget(boardEl, board, slotRect, x, release.y, id)\n', replacement: '  return findDropTarget(boardEl, board, slotRect, x, aim.y, id)\n', when: when('flick-aims-slot') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightGestures.ts',
    edits: [
      { marker: "  scene.addEventListener('pointerdown', onScenePress, true)\n", replacement: '', when: when('outside-press-acts') },
      { marker: '    if (!dismissed) return\n', replacement: '    return\n', when: when('outside-click-acts') },
      { marker: '    const drop = aimTarget(f)\n', replacement: '    const drop = dropTarget(f.px, f.py, f.id)\n', when: when('flick-ignored') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightMoveOpen.ts',
    edits: [
      { marker: '    if (!move || move.landing.some((id) => id in airborne)) return\n', replacement: '    if (!move) return\n', when: when('move-opens-early') },
      { marker: "    const leaving = [...flights.values()].filter((f) => f.mode === 'crumple')\n", replacement: '    const leaving: Flight[] = []\n', when: when('move-ignores-crumple') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/FlightCardBody.tsx',
    edits: [
      { marker: '            if (focused && focused !== document.body && !disclosure.current.contains(focused)) return\n', replacement: '', when: when('move-steals-focus') },
      { marker: "    document.addEventListener('pointerdown', dropWaitingOpen)\n", replacement: "    document.addEventListener('pointerdown', dropWaitingOpen, true)\n", when: when('second-move-reopens') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/FlightCardSurface.tsx',
    edits: [
      { marker: '    if (!status.supported) onRefused(id)\n', replacement: '    if (false) onRefused(id)\n', when: when('refusal-ignored') },
    ],
  },
]
