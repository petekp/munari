// Tweak panel source patches — the lab-interactions faults that break the
// lab's shared tuning panel (components/tweakPanel.tsx) and its copy fallback
// dialog, which sourcePatches.mjs serves under LAB_FAULT. The tweak panel part
// of the gate (tweakPanel.mjs) must catch each one (faults.mjs says how).

const when = (fault) => (context) => context.fault === fault

export const tweakPanelFaults = {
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
  'panel-copy-fallback-inline': { about: 'the tweak panel shows the values it could not copy in a box under Reset and Copy, which lifts them' },
  'panel-copy-fallback-not-modal': { about: 'the tweak panel\'s copy fallback opens as a non-modal dialog, so Tab still reaches the panel behind it' },
  'panel-copy-fallback-escape-closes-panel': { about: 'Escape in the tweak panel\'s copy fallback reaches the panel\'s own Escape handler and closes the whole panel' },
}

export const tweakPanelPatches = [
  {
    probe: 'lab-interactions',
    file: 'apps/lab/src/components/tweakPanel.tsx',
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
    file: 'apps/lab/src/components/CopyFallbackDialog.tsx',
    edits: [
      { marker: '    <dialog\n', replacement: '    <div\n', when: when('panel-copy-fallback-inline') },
      { marker: '    </dialog>\n', replacement: '    </div>\n', when: when('panel-copy-fallback-inline') },
      { marker: 'dialog.current.showModal()', replacement: 'dialog.current.show()', when: when('panel-copy-fallback-not-modal') },
      { marker: "      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}\n", replacement: '', when: when('panel-copy-fallback-escape-closes-panel') },
    ],
  },
]
