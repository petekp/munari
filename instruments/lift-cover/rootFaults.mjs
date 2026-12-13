// lift-cover root faults — the faults the three.js root fixture serves (BINDING=root
// MODE=fixture), and the timing each needs. faults.mjs merges them into the fault table;
// sourcePatches.mjs holds the edits that make each one.

// `root-late-front` runs on the three.js fixture (BINDING=root): Front Card's raster
// counts as not ready until 750 ms after the lift, as a capture that finishes later
// than the card below it would, so the landing law must hold Back Card until then.
const ROOT_LATE_FRONT_MS = 750

// `root-suspended-front` suspends Front Card's presenter for 750 ms after each lift, so the
// Surface asks for the canvas with no presenter mounted while its page copy shows.
// `root-split` keeps Split Right from writing color until 1,000 ms after the lift once
// Split Card may present, so Split Left could draw while its Surface still shows its page
// copy. The lift reaches that point well inside the 1,000 ms.
const ROOT_SUSPEND_MS = 750
const ROOT_SPLIT_MS = 1000
const rootSplitHold = { ms: ROOT_SPLIT_MS, hidden: 'Split Right', fromGl: true }

// `root-slow-finish` gives Front Card a glass finish and holds the finish code's first load
// until 750 ms after the lift, so Front Card lifts on its finish's stand-in material, which
// ranks it where the glass will draw: blended, over Back Card. The code loads once per page,
// so one switch a load. `root-slow-finish-unseen` holds Front Card's compile without the stand-in
// material, so Front Card keeps three's default opaque material, which the landing law ranks under the blended Back Card
// (decisions.md #111).
const ROOT_FINISH_HOLD_MS = 750
export const ROOT_SLOW_FINISH_FAULTS = ['root-slow-finish', 'root-slow-finish-unseen']

export const rootFaults = {
  'root-suspended-front': { caseId: null, bindings: ['root'], rootQuery: `suspend=${ROOT_SUSPEND_MS}`, description: `Front Card's presenter is suspended for ${ROOT_SUSPEND_MS} ms after each lift` },
  'root-suspended-front-unseen': { caseId: 'landed-first', bindings: ['root'], rootQuery: `suspend=${ROOT_SUSPEND_MS}`, dropsPageHolds: true, description: 'root-suspended-front with page holds left out of the landing pass, so Back Card lands while Front Card has no presenter' },
  'root-split': { caseId: null, bindings: ['root'], rootQuery: 'split=1', split: true, rootHold: rootSplitHold, description: `Split Right cannot write color until ${ROOT_SPLIT_MS} ms after the lift` },
  'root-split-unseen': { caseId: null, splitCase: true, bindings: ['root'], rootQuery: 'split=1', split: true, rootHold: rootSplitHold, description: 'root-split with the landing law letting a group member land while another member cannot' },
  'root-late-front': { caseId: null, bindings: ['root'], rootHold: { ms: ROOT_LATE_FRONT_MS, hidden: 'Front Card' }, description: `Front Card's raster is held ${ROOT_LATE_FRONT_MS} ms past the lift` },
  'root-late-front-unseen': { caseId: 'landed-first', bindings: ['root'], rootHold: { ms: ROOT_LATE_FRONT_MS, hidden: 'Front Card', unseen: true }, description: 'root-late-front with the landing pass switched off, so Back Card lands while Front Card still lifts' },
  'root-slow-finish': { caseId: null, bindings: ['root'], switches: 1, rootQuery: 'front=finish', rootFinishHoldMs: ROOT_FINISH_HOLD_MS, description: `Front Card's glass finish code loads ${ROOT_FINISH_HOLD_MS} ms after the lift; Back Card must wait for Front Card while it loads` },
  'root-slow-finish-unseen': { caseId: 'landed-first', bindings: ['root'], switches: 1, rootQuery: 'front=finish', rootFinishHoldMs: ROOT_FINISH_HOLD_MS, description: 'root-slow-finish with the compile held but no stand-in material, so the landing law ranks Front Card as opaque, under Back Card' },
  'root-removal-unseen': { caseId: null, bindings: ['root'], switches: 0, engines: ['native'], removalUnseen: true, description: 'Surface.Mesh draws no frame when its mesh leaves the scene, and SurfaceRoot asks for none when its Surface changes, so removing a lifted Surface leaves its last pixels on an idle canvas' },
  'root-unplaced-density': { caseId: null, bindings: ['root'], switches: 0, engines: ['native'], unplacedDensity: true, description: "Surface.Mesh's raster listener proposes a density from a mesh no frame has placed, in any draw, so a mesh that mounts in the same commit as a sibling's removal is captured from its default pose" },
  'root-paint-draw-density': { caseId: null, bindings: ['root'], switches: 0, engines: ['native'], paintDrawDensity: true, description: "Surface.Mesh's raster listener proposes a density in the draw before the paint, so a card resized in the same commit as a sibling's removal is captured from its old pose and new size" },
  'root-frame-removal-unseen': { caseId: null, bindings: ['root'], switches: 0, engines: ['native'], frameRemovalUnseen: true, description: 'FrameSurface asks for its next frame when it unmounts instead of drawing before the paint, so a removal after a draw leaves its mesh on screen for that paint' },
}
