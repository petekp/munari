// Handoff-fidelity faults — the deliberate faults the gate must catch.
// Each fault breaks one thing a handoff has to keep, in the served library
// code. A gate run with HANDOFF_FIDELITY_FAULT=<name> must fail, on every
// recording of an entry and engine the fault reaches, on some handoff of each
// step and direction the fault names (run.mjs checks it). One action can make
// several hold changes, so the fault shows on one of them.
//
// focus-twin reaches the /gpu lifting copy under snapDOM, page to scene: a
// clone is the only copy where the [data-focus-visible] twin stands in for
// :focus-visible. html-in-canvas draws the live, focused node, and snapDOM
// reads the live node's computed style, so both keep the ring without the
// twin. selection-hold reaches html-in-canvas only, since snapDOM moves no
// node. It fails page to scene; back on the page, both frames lack the
// selection. selection-landing keeps the selection through the lift and drops
// it only when the content moves back to the page, so it fails scene to page
// alone: the scene frame draws the live node's highlight and the landed page
// shows none. selection-clear is its snapDOM peer. It empties the page
// before the lift, and then every frame lacks the selection alike, so the gate
// requires the page to show the selection before the lift. selection-undrawn
// drops only the copy's highlight.
//
// corner-shade and interior-shade bound the one shade the gate accepts on a
// rounded edge's antialiasing (decisions.md #92). corner-shade moves the
// scene's partly covered pixels two levels, interior-shade its fully
// covered pixels one, each channel toward the middle of its range so black
// and white both change, judged by the alpha the scene draws, so a corner the
// capture carries is covered as well as one the corner mask cuts. Both shift
// the encoded color the canvas receives.
// They reach every recording, but on the fixture only the rounded layouts
// have a corner ramp, so run them with HANDOFF_FIDELITY_ONLY on those layouts.
// caret-shade bounds the one shade accepted on content painted after a
// focused field (decisions.md #93): it moves the fully covered pixels two
// levels, and must fail there. interior-shade, at one level, must fail
// the focus step outside that content.
// image-shade bounds the one shade accepted on a scaled image (decisions.md
// #100): it moves the fully covered pixels two levels, and must fail the
// gallery's crossings on the photograph. interior-shade, at one level, must
// fail them off it.
// motion-frame bounds the levels accepted on content a linear translation
// moves (decisions.md #101): landed motion shows one 60 Hz frame behind the
// capture the scene last showed, and the gate must fail the landing on that
// content. Motion lands one of two ways, and the fault breaks both. `live`
// content on html-in-canvas runs in the scene and rewinds to the read of the
// capture the scene last drew; the fault rewinds it a frame further.
// Held content resumes from its pause; the fault resumes it a frame back.
// snapDOM does not honor `live` (`honorsSurfaceLive`), so its motion-live
// content is held like the rest. Run it with HANDOFF_FIDELITY_ONLY on the
// motion layouts.
// motion-upload stands beside it on `/gpu` (decisions.md #66): the tick
// uploads before its crossing step, so the landing frame can upload a paint
// the scene never draws. The fault dates the landing by that upload, and the
// gate must fail the landing. Only native `live` content rewinds, so run it
// with HANDOFF_FIDELITY_ONLY on `^fixture/gpu/motion-live native `.
// motion-landing-pause stands beside them (decisions.md #66): the landing
// frame shows the capture's pose, and each frame after it must show the
// content one frame of travel further on. The fault keeps rewound content
// paused through the landing frame and plays it on the next, so the content
// holds its pose a frame longer, and the gate must fail each landing's run-on.
// On root it also leaves the capture copy, which `matchMotion` paused to
// match, paused, and the second lift fails on the moving bar.
// Run it with HANDOFF_FIDELITY_ONLY on `^fixture/(gpu|root)/motion-live native `.
// motion-lift-behind completes each hold's pause a 60 Hz frame before the
// timeline's time, so held content steps back one or two frames as it stops
// and only the lift's stop fails
// (decisions.md #66). Run it with HANDOFF_FIDELITY_ONLY on `^fixture/(gpu|root)/motion`.
// transformed-shade bounds the two levels accepted on rotated or scaled
// content (decisions.md #104): it moves the fully covered pixels three
// levels, and must fail the logo's handoffs on its letters and the
// postcard's lift on its stamp. logo-dodge stands beside it:
// the pointer dodge chases a lean the crossing already scaled, so the letters
// land still leaning, and the gate must fail every landing on them.
// discard-floor raises the shared alpha discard floor to 0.004 (decisions.md
// #119), so the scene drops fragments whose alpha stores as 1/255 and the page
// keeps, and must fail every handoff of gpu-studio's flight card and the plain
// handoffs of the shadowed layout on both entries. Run it with
// HANDOFF_FIDELITY_ONLY on `^(fixture/(gpu|root)/shadowed|scene/gpu-studio) `.
// selection-edge stands beside the levels accepted on a selected line's
// first and last device column (decisions.md #98): the /gpu lifting copy
// draws its selection's line boxes one device pixel right of native, and the
// gate must still fail the selection lift. html-in-canvas alone draws the
// line boxes.
// page-grid drops the page slot's device-grid offset
// (surfacePageSlotDeviceGrid.ts), so a Surface under an ancestor translated
// between device pixels composites off the grid the scene draws on. It must
// fail the plain and resize handoffs of the translated-quarter layout on both
// entries, and the renderer handoffs of scene/logo-upright, whose scene adds
// the same offset itself (logoPaintLaw.ts, decisions.md #115). Run it with
// HANDOFF_FIDELITY_ONLY on
// `^(fixture/(gpu|root)/translated-quarter|scene/logo-upright) `:
// scene/logo-still has a renderer step too, and its tilted letters carry no
// offset.
// logo-edge-alpha and logo-boot-lean break the logo's upright pose, where a
// letter is only translated and the scene must match the page to 0 px
// (decisions.md #115). Run them with HANDOFF_FIDELITY_ONLY on
// `^scene/logo-upright `: logo-still's allowance accepts what they change.
// host-space-rect-size reads the page slot's size from its rect divided by the
// block's probed scale, as the upright branch once did; the resize step must
// then land a row short. Run it with HANDOFF_FIDELITY_ONLY on
// `^fixture/root/translated-inexact `, where the probes carry float error.
// element-hold-early hides an exclusive ElementSurface's element as the lift
// starts, before the scene has drawn its copy, so the frame after the hold
// shows neither, and the gate must fail every lift on the element entry.
// element-release-late shows the element two frames after the scene stops
// drawing its copy, and the gate must fail every landing there. element-pad
// measures the copy's chrome from the store around it rather than from the
// element, so the store keeps no pad for the form's shadow; the gate must
// fail the shadowed layout's plain handoffs. Run it with
// HANDOFF_FIDELITY_ONLY on `^fixture/element/shadowed `.
// element-layer-phase lays the copy out at the form's layout phase, as if its
// will-change layer did not round where the page paints it (platform.md #51),
// and the gate must fail the plain handoffs of the offset layouts the
// rounding moves: offset-quarter at DPR 2 and offset-three-quarter at both.
// At DPR 1 offset-quarter's vertical quarter pixel changed no pixel under the
// fault.
// It reaches html-in-canvas only: the copy carries the form's own
// will-change, and snapDOM's raster rounds it as the page does
// (probe:element-capture checks a layered ancestor on both engines).
// Run it with HANDOFF_FIDELITY_ONLY on
// `^fixture/element/offset-(quarter .* dpr2|three-quarter )`.
// field-selection removes the text field selection that the /gpu lifting copy
// draws (decisions.md #110), and the gate must fail the note and
// card-selection lifts.

export const faults = {
  'focus-twin': {
    entries: ['gpu'],
    engines: ['snapdom'],
    steps: ['focus'],
    directions: ['page-to-scene'],
    about: 'the visual copy no longer mirrors :focus-visible, so the focus ring is missing from it',
  },
  'half-pixel': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'the scene copy is drawn half a pixel lower than the page copy',
  },
  'selection-hold': {
    entries: ['gpu', 'root'],
    engines: ['native'],
    steps: ['selection'],
    directions: ['page-to-scene'],
    about: 'a move no longer puts the document selection back',
  },
  'selection-landing': {
    entries: ['gpu', 'root'],
    engines: ['native'],
    steps: ['selection'],
    directions: ['scene-to-page'],
    about: 'the move back to the page no longer keeps the document selection',
  },
  'corner-shade': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'ramp',
    levels: 2,
    about: 'the scene copy draws its rounded corners two levels off',
  },
  'interior-shade': {
    entries: ['gpu', 'root', 'element'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'interior',
    levels: 1,
    about: 'the scene copy draws its fully covered pixels one level off',
  },
  'discard-floor': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: ['flight', 'note', 'card-selection', 'plain'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'the library discards a fragment whose alpha stores as 1/255, so the scene drops the faint pixels the page keeps',
  },
  'caret-shade': {
    entries: ['gpu', 'root', 'element'],
    engines: ['native', 'snapdom'],
    steps: ['focus'],
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'caret',
    levels: 2,
    about: 'the scene copy draws its fully covered pixels two levels off, past the shade accepted after a focused field',
  },
  'image-shade': {
    entries: ['root'],
    engines: ['native', 'snapdom'],
    steps: ['cross'],
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'scaled',
    levels: 2,
    about: 'the scene copy draws its fully covered pixels two levels off, past the shade accepted on a scaled image',
  },
  'motion-frame': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['scene-to-page'],
    acts: 'motion',
    about: 'moving content lands one 60 Hz frame behind the capture the scene last showed',
  },
  'motion-upload': {
    entries: ['gpu'],
    engines: ['native'],
    steps: 'every',
    directions: ['scene-to-page'],
    acts: 'motion',
    about: 'a /gpu landing dates live content by the newest upload, which the scene may never draw',
  },
  'motion-landing-pause': {
    entries: ['gpu', 'root'],
    engines: ['native'],
    steps: 'every',
    directions: ['scene-to-page'],
    acts: 'run-on',
    about: 'rewound content stays paused through the landing frame and plays on the next',
  },
  'motion-lift-behind': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene'],
    acts: 'stop',
    about: 'a hold stops moving content one or two 60 Hz frames behind the pose the page showed',
  },
  'field-selection': {
    entries: ['gpu'],
    engines: ['native'],
    steps: ['note', 'card-selection'],
    directions: ['page-to-scene'],
    about: 'the lifting copy draws no text field selection',
  },
  'selection-edge': {
    entries: ['gpu'],
    engines: ['native'],
    steps: ['selection'],
    directions: ['page-to-scene'],
    about: 'the lifting copy draws its selection line boxes one device pixel right of the native selection',
  },
  'transformed-shade': {
    entries: ['root'],
    engines: ['native', 'snapdom'],
    steps: ['renderer', 'lift'],
    directions: ['page-to-scene', 'scene-to-page'],
    acts: 'transformed',
    levels: 3,
    about: 'the scene copy draws its fully covered pixels three levels off, past the two accepted on rotated or scaled content',
  },
  'logo-dodge': {
    entries: ['root'],
    engines: ['native', 'snapdom'],
    steps: ['renderer'],
    directions: ['scene-to-page'],
    acts: 'transformed',
    about: 'the pointer dodge chases a lean the crossing already scaled, so the letters still lean when they land',
  },
  'logo-edge-alpha': {
    entries: ['root'],
    engines: ['native'],
    steps: ['renderer'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'the letter material discards a fragment whose alpha stores as 1/255, so the scene drops the faintest edge pixels the page draws',
  },
  'host-space-rect-size': {
    entries: ['root'],
    engines: ['native'],
    steps: ['resize'],
    directions: ['scene-to-page'],
    about: 'the page slot is sized from its rect over the probed scale of the block, so a float error in the probes rounds the resized form a row short',
  },
  'logo-boot-lean': {
    entries: ['root'],
    engines: ['native'],
    steps: ['renderer'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'the letters boot leaning and their springs never land, so an upright letter keeps a tilt too small to see and the scene never draws it as only translated',
  },
  // Only a canvas off the device grid shows it, so run it with
  // HANDOFF_FIDELITY_ONLY on `^fixture/gpu/translated-quarter native `.
  'selection-origin': {
    entries: ['gpu'],
    engines: ['native'],
    steps: ['selection'],
    directions: ['page-to-scene'],
    about: 'the lifting copy rounds its selection line boxes from the page, not from the canvas child it is painted from',
  },
  'page-grid': {
    entries: ['gpu', 'root'],
    engines: ['native', 'snapdom'],
    steps: ['plain', 'resize', 'renderer'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'the page slot drops its device-grid offset, so it composites off the grid the scene draws on',
  },
  'element-hold-early': {
    entries: ['element'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['page-to-scene'],
    about: 'an exclusive ElementSurface hides its element when the lift starts, before the scene draws the copy',
  },
  'element-release-late': {
    entries: ['element'],
    engines: ['native', 'snapdom'],
    steps: 'every',
    directions: ['scene-to-page'],
    about: 'an exclusive ElementSurface shows its element two frames after the scene stops drawing the copy',
  },
  'element-layer-phase': {
    entries: ['element'],
    engines: ['native'],
    steps: ['plain'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: "an ElementSurface lays its copy out at the element's layout phase, not the device pixel the element's layer rounds it to",
  },
  'element-pad': {
    entries: ['element'],
    engines: ['native', 'snapdom'],
    steps: ['plain'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: "an ElementSurface measures its chrome from the copy's store, so the form's shadow gets no pad",
  },
  // Run it with HANDOFF_FIDELITY_ONLY on `^scene/controls snapdom `.
  'unplaced-raster-density': {
    entries: ['root'],
    engines: ['snapdom'],
    steps: ['toggle'],
    directions: ['page-to-scene'],
    about: 'a Surface.Mesh no frame has placed yet proposes a raster density from its default pose, so the first scene frame samples a low-resolution capture',
  },
  'selection-clear': {
    entries: ['gpu', 'root'],
    engines: ['snapdom'],
    steps: ['selection'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'a snapDOM capture clears the document selection, so the page shows none',
  },
  'selection-undrawn': {
    entries: ['gpu', 'root'],
    engines: ['snapdom'],
    steps: ['selection'],
    directions: ['page-to-scene', 'scene-to-page'],
    about: 'a snapDOM capture leaves out the selection the page shows',
  },
}
