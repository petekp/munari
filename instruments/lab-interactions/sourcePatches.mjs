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
  'claim-drops-burst': { about: 'a Genie drag claims at the merged pointermove that crossed the claim distance, so the travel merged into it is lost' },
  'flick-ignored': { about: 'a released card lands in the slot under the release point, whatever the throw' },
  'flick-aims-slot': { about: 'a thrown card takes its slot from where the throw carries it, so a downward flick lands below the hand' },
  'late-release-slows': { about: 'a release that trails the last move is read as the hand slowing down, so a flick loses most of its speed' },
  'phone-two-columns': { about: 'Flight keeps two columns on a phone, so Today runs off the right edge' },
  'phone-drops-in-queue': { about: 'a drop picks its column across the board only, so on a phone, with the columns stacked, every drop lands in Queue' },
  'touch-drags-anywhere': { about: 'a touch anywhere on a resting card starts a drag, so a swipe on its body lifts it instead of scrolling' },
  'airborne-board-pans': { about: 'the board keeps its pans while a card is in the air, so a swipe under a floating card scrolls the page' },
  'move-closes-on-touch': { about: 'a finger\'s press anywhere on a card closes its Move panel at once, so a swipe on the card\'s body closes the panel it scrolls toward' },
  'move-closes-on-scroll': { about: 'a touch press the browser turns into a scroll closes an open Move panel' },
  'card-refuses-pan': { about: 'a resting card refuses every touch pan, so a swipe on its body cannot scroll the board' },
  'touch-del-hidden': { about: 'the ✕ stays hidden on touch screens' },
  'touch-del-small': { about: 'the ✕ keeps its 22 px hit area on touch screens' },
  'touch-del-over-title': { about: 'the touch ✕\'s 44 px hit area reaches over the top edge of its card\'s title' },
  'undo-loses-place': { about: 'Undo puts a deleted card back at the end of its column' },
  'restore-stays-empty': { about: 'Restore the board brings back the cards but leaves the columns empty' },
  'edge-scroll-off': { about: 'a card held at the bottom edge of the board does not scroll it' },
  'edge-scroll-stale': { about: 'the board scrolls under a card held at its edge, but the card keeps its old slot until the hand moves' },
  'slide-off-deletes': { about: 'with the renderer, a press that slides off the ✕ before the card balls up still deletes it' },
  'relay-click-deletes': { about: 'the library\'s relayed click on a floating card\'s ✕ counts as a key press and deletes a card whose press was called off' },
  'crush-ignores-drag': { about: 'the crush keeps running after a hand drags off the ✕, so a slow slide off balls the card up and deletes it' },
  'escape-misses-move-panel': { about: 'Escape while another card\'s Move panel has focus closes the panel and leaves a held delete running' },
  'refused-press-kept': { about: 'a still press on the ✕ of a card the scene refuses mid-press keeps the card at the click' },
  'crumple-keeps-press-origin': { about: 'a press on a floating card\'s ✕ measures its travel from the tap that floated the card, so a click on it calls the delete off' },
  'touch-targets-off': { about: 'nav links and touch targets keep only their own box on a touch screen, 20 to 30 px tall' },
  'touch-targets-over-neighbours': { about: 'a touch target\'s 44 px hit area draws over its neighbours, so a link takes taps on the link above it' },
  'style-header-unwrapped': { about: 'the Style page\'s header nav keeps one line, so on a 320 px phone its last links sit past the viewport edge' },
  'narrow-header-wordmark-full': { about: 'Home\'s, Why\'s and Architecture\'s headers keep a 30 px wordmark on a 320 px phone, so the Agent prompt button ends past the viewport edge' },
  'bar-wordmark-starts-awake': { about: 'the site bar\'s wordmark clock starts awake, so the wordmark morphs for 6 s while a demo loads' },
  'tweaks-drops-focus': { about: 'opening or hiding a demo\'s Tweaks panel unmounts the focused button and leaves keyboard focus on the page body' },
  'contents-rows-close': { about: 'Why\'s and Style\'s contents keep rows 28 px apart on a touch screen, so each link takes taps across under 44 px' },
  'surface-touch-action-ignored': { about: 'a touch drag on Surface content that allows no panning lets the browser pan, so it cancels the drag after a few pixels' },
  'surface-capture-off': { about: 'a Surface press does not capture the pointer, so a drag stops reaching the pressed control when it leaves the slab' },
  'surface-touch-blocks-scroll': { about: 'a touch press on Surface content that allows panning is held as if it allowed none, so a swipe on a dial label never scrolls the page' },
  'rest-keeps-drawing': { about: 'useRestClock keeps its work claim after the clock rests, so the canvas draws every frame at rest' },
  'panel-message-shifts': { about: 'the tweak panel adds its message line only while a message shows, so Reset and Copy move' },
  'panel-hint-room-dropped': { about: 'the tweak panel\'s message line keeps one line of height, so a shorter message replacing a wrapped hint moves Reset and Copy' },
  'panel-undo-any-control': { about: 'the tweak panel refuses Undo while any of its controls has focus, so Undo after pressing Reset cannot undo a scene\'s text' },
  'panel-field-kept': { about: 'a tweak panel field keeps its element when focus leaves, so its typed steps stay in the page\'s undo history' },
  'panel-number-field-kept': { about: 'a tweak panel number field keeps its element when focus leaves, so its typed steps stay in the page\'s undo history' },
  'panel-field-kept-after-away': { about: 'a tweak panel field left by leaving the window keeps its element when focus comes back elsewhere in the page, so its typed steps stay in the page\'s undo history' },
  'panel-undo-leaves-field': { about: 'Undo in a tweak panel field goes on past the field\'s own steps into the page\'s other edits' },
  'panel-undo-refused': { about: 'the tweak panel refuses every Undo, so a panel field cannot undo its own typing' },
  'panel-reset-message-dropped': { about: 'the tweak panel\'s Reset shows no "Defaults restored."' },
  'panel-message-timed-from-press': { about: 'the tweak panel counts a message\'s 1.5 s from the press, so Reset\'s render cuts it short' },
}

const when = (fault) => (context) => context.fault === fault

const touchTargetArea = "  :is(.m-link--nav, .m-touch-target)::after { content: ''; position: absolute; z-index: -1; inset: min(0px, (100% - 44px) / 2); }\n"

const tweakPanel = 'apps/lab/src/components/tweakPanel.tsx'

export const sourcePatches = [
  {
    probe: 'lab-interactions',
    file: tweakPanel,
    edits: [
      { marker: '<p className="tweak-panel-feedback">', replacement: '{footerMessage ? <p className="tweak-panel-feedback">', when: when('panel-message-shifts') },
      { marker: '            {footerHint ? <span className="tweak-panel-feedback-room" aria-hidden="true">{footerHint}</span> : null}\n          </p>', replacement: '            {footerHint ? <span className="tweak-panel-feedback-room" aria-hidden="true">{footerHint}</span> : null}\n          </p> : null}', when: when('panel-message-shifts') },
      { marker: '{footerHint ? <span className="tweak-panel-feedback-room" aria-hidden="true">{footerHint}</span> : null}', replacement: '', when: when('panel-hint-room-dropped') },
      { marker: ' && focused.matches(PANEL_TEXT_FIELD)', replacement: '', when: when('panel-undo-any-control') },
      { marker: 'if (document.hasFocus()) setGeneration((current) => current + 1)', replacement: 'if (document.hasFocus()) return', when: when('panel-field-kept') },
      { marker: '            key={fieldKey}\n            type="number"', replacement: '            type="number"', when: when('panel-number-field-kept') },
      { marker: '    else setAwayField(field)\n', replacement: '', when: when('panel-field-kept-after-away') },
      { marker: "document.addEventListener('beforeinput', keepUndoInField, true)", replacement: '', when: when('panel-undo-leaves-field') },
      { marker: ' && event.target !== focused) event.preventDefault()', replacement: ') event.preventDefault()', when: when('panel-undo-refused') },
      { marker: "    flash('reset')\n", replacement: '', when: when('panel-reset-message-dropped') },
      { marker: '    setFeedback({ kind })\n', replacement: '    setFeedback({ kind })\n    window.setTimeout(() => setFeedback(null), MESSAGE_SHOWN_MS)\n', when: when('panel-message-timed-from-press') },
    ],
  },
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
    file: 'packages/react/src/primitives/restClockWork.ts',
    edits: [{ marker: '        release?.()\n        release = null\n', replacement: '', when: when('rest-keeps-drawing') }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/style/style.css',
    edits: [{ marker: '.style-header nav { display: flex; flex-wrap: wrap;', replacement: '.style-header nav { display: flex;', when: when('style-header-unwrapped') }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/components/TuningPanel.tsx',
    edits: [{ marker: ';(open ? hide : toggle).current?.focus()', replacement: '', when: when('tweaks-drops-focus') }],
  },
  ...['home/home.css', 'why/why.css', 'architecture/architecture.css'].map((file) => ({
    probe: 'lab-interactions',
    file: `apps/lab/src/scenes/${file}`,
    edits: [{ marker: '--wordmark-base: 26px;', replacement: '', when: when('narrow-header-wordmark-full') }],
  })),
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/components/SceneNav.tsx',
    edits: [{ marker: '<MunariLogo start="rest" />', replacement: '<MunariLogo />', when: when('bar-wordmark-starts-awake') }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/why/why.css',
    edits: [{ marker: '    row-gap: var(--m-s5);\n', replacement: '', when: when('contents-rows-close') }],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/style/style.css',
    edits: [{ marker: '.style-contents { row-gap: var(--m-s5); }', replacement: '', when: when('contents-rows-close') }],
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
      { marker: "      if (e.pointerType !== 'mouse' && !closestFrom(e.target, 'h3')) return\n", replacement: '', when: when('touch-drags-anywhere') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flight.css',
    edits: [
      { marker: '  .l14-board { grid-template-columns: 1fr; gap: 28px; }\n', replacement: '  .l14-board { gap: 28px; }\n', when: when('phone-two-columns') },
      { marker: '  cursor: grab;\n  touch-action: manipulation;\n', replacement: '  cursor: grab;\n  touch-action: none;\n', when: when('card-refuses-pan') },
      { marker: '.l14-inner:has(.l14-slot[data-flying]) {\n  touch-action: none;\n', replacement: '.l14-inner:has(.l14-slot[data-flying]) {\n', when: when('airborne-board-pans') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightDelete.css',
    edits: [
      { marker: '  .l14-del { position: relative; opacity: 1; }\n', replacement: '  .l14-del { position: relative; }\n', when: when('touch-del-hidden') },
      { marker: "    content: '';\n    position: absolute;\n", replacement: '    content: none;\n    position: absolute;\n', when: when('touch-del-small') },
      { marker: '    inset: -17px -11px -5px;\n', replacement: '    inset: -11px;\n', when: when('touch-del-over-title') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/FlightUndo.tsx',
    edits: [
      { marker: '    setBoard({ ...START })\n', replacement: '', when: when('restore-stays-empty') },
      { marker: '  const at = nextAt >= 0 ? nextAt : previousAt >= 0 ? previousAt + 1 : Math.min(deleted.position, list.length)\n', replacement: '  const at = list.length\n', when: when('undo-loses-place') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightDriver.ts',
    edits: [
      { marker: '  const pz = f.plate.p.z + f.stackZ * Math.min(1, Math.max(0, f.plate.p.z / LIFT_Z))\n', replacement: '  const pz = f.plate.p.z\n', when: when('flat-stack') },
      { marker: '  if (e.clientX === f.releaseX && e.clientY === f.releaseY) {\n', replacement: '  if (false) {\n', when: when('late-release-slows') },
      { marker: '  if (!(f.crumpleHeld && hasDragged(f) && !wadFormed(f.crumpleT))) f.crumpleT', replacement: '  f.crumpleT', when: when('crush-ignores-drag') },
      { marker: '    startTravel(f, trustedPress)\n', replacement: '', when: when('crumple-keeps-press-origin') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightCarry.ts',
    edits: [
      { marker: '    const distance = Math.max(box.top - y, 0, y - box.bottom)\n', replacement: '    const distance = 0\n', when: when('phone-drops-in-queue') },
      { marker: '  return findDropTarget(boardEl, board, slotRect, x, y, id, release.y)\n', replacement: '  return findDropTarget(boardEl, board, slotRect, x, y, id, aim.y)\n', when: when('flick-aims-slot') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightEdgeScroll.ts',
    edits: [
      { marker: "  window.addEventListener('pointermove', onMove, true)\n", replacement: '', when: when('edge-scroll-off') },
      { marker: 'if (h.ready) reaim(h)\n', replacement: 'if (h.ready) void h\n', when: when('edge-scroll-stale') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/genie/GenieGestures.tsx',
    edits: [
      { marker: '      return [...samples, e].find(claims)\n', replacement: '      return [e].find(claims)\n', when: when('claim-drops-burst') },
    ],
  },
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/scenes/flight/flightGestures.ts',
    edits: [
      { marker: "  window.addEventListener('keydown', onKey, true)\n", replacement: "  window.addEventListener('keydown', onKey)\n", when: when('escape-misses-move-panel') },
      { marker: "  return hasDragged(flight) ? 'keep' : 'click'\n", replacement: "  return 'keep'\n", when: when('refused-press-kept') },
      { marker: "  scene.addEventListener('pointerdown', onScenePress, true)\n", replacement: '', when: when('outside-press-acts') },
      { marker: '    if (!dismissed) return\n', replacement: '    return\n', when: when('outside-click-acts') },
      { marker: '    const drop = aimTarget(f)\n', replacement: '    const drop = dropTarget(f.px, f.py, f.id)\n', when: when('flick-ignored') },
      { marker: '      if (!released || (!wadFormed(f.crumpleT) && hasDragged(f))) {\n', replacement: '      if (!released) {\n', when: when('slide-off-deletes') },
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
      { marker: "      const startsDrag = event.pointerType === 'mouse' || (target instanceof Element && Boolean(target.closest('.l14-card h3')))\n", replacement: '      const startsDrag = true\n', when: when('move-closes-on-touch') },
      { marker: "        if (up.type === 'pointercancel' && up.pointerType !== 'mouse') {\n", replacement: '        if (false) {\n', when: when('move-closes-on-scroll') },
      { marker: '              if (e.detail === 0 && e.nativeEvent.isTrusted) onDelete()\n', replacement: '              if (e.detail === 0) onDelete()\n', when: when('relay-click-deletes') },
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
