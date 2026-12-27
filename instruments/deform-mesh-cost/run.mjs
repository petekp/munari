// deform-mesh-cost probe — what each CPU-deformed scene mesh costs the main
// thread per deform, at the segment counts the scene declares.
//
// A scene that bends its Surface mesh on the CPU runs its law at every
// vertex, writes the positions back (deformSurfaceGeometry), and, where it
// shades the bend, recomputes normals, on every frame the shape moves. The
// mesh's vertex count sets that cost. This probe loads each scene's own law
// and mesh sizing through Vite, deforms a plane laid out as the /gpu Surface lays it out at a
// mid-flight pose, and reports the first call's ms and the median ms per deform over REPEATS runs,
// at rest (the same pose again, which moves no vertex) and moving (every
// vertex shifted each call). Normals are recomputed, as the scenes do, only
// when the deform moved the position version. `finishDirections` is the time a
// finish adds to a moving frame to find the bend's own directions
// (surfaceNormalLaw.ts), whether or not the scene wears one. `build` is the time to lay the flat
// mesh out. A Surface builds its mesh and finds its first directions once, so
// `firstMs` is what those two cost it. It asserts nothing: it is the
// measurement a mesh-density or deform change states, run on the old and new
// tree in turn.
//
// Limits: Node's V8, not a browser tab, so no GC pressure from the page and
// no GPU upload; the browser cost of uploading the positions is on top. One
// process runs every scene, so only the first scene's `firstMs` starts with
// uncompiled code.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { createServer } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..', '..')
const REPEATS = Number(process.env.REPEATS ?? 400)

const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const load = (p) => vite.ssrLoadModule(p)
const [THREE, deform, plane, normalLaw, genie, studioGenie, tear, page, peel, paper, notes] = await Promise.all([
  load('three'),
  load('/packages/react/src/primitives/surface/surfaceDeform.ts'),
  load('/packages/react/src/gpu/surfacePlane.ts'),
  load('/packages/react/src/primitives/surface/surfaceNormalLaw.ts'),
  load('/apps/lab/src/scenes/genie/genieLaw.ts'),
  load('/apps/lab/src/scenes/gpu-studio/gpuStudioGenie.tsx'),
  load('/apps/lab/src/scenes/tear-planner/tearPlannerFoldLaw.ts'),
  load('/apps/lab/src/scenes/tear-planner/TearPlannerPage.tsx'),
  load('/apps/lab/src/scenes/frontier-prototype/frontierPeelLaw.ts'),
  load('/apps/lab/src/scenes/light/lightPaperLaw.ts'),
  load('/apps/lab/src/scenes/review-notes/reviewNotesLaw.ts'),
])
await vite.close()

const genieFlight = (w, h, dockX, dockY, slotHalf, loopRadius) => {
  const params = { ...genie.GENIE_DEFAULTS, w, h, dockX, dockY, slotHalf, loopRadius }
  return { size: [w, h], segments: genie.genieMeshSegments(w, h, loopRadius), place: (x, y) => genie.genieWarp(x / w, y / h, 0.4, params) }
}
function tearSheet(scene, sheet) {
  const { fold } = tear.solveFold(sheet.width - 2, sheet.height - 2, sheet.width - 120, sheet.height - 160, sheet.width, sheet, true)
  return { scene, size: [sheet.width, sheet.height], segments: tear.tearSheetMeshSegments(sheet.width, sheet.height), place: (x, y) => tear.foldPoint(x, y, fold) }
}
const DENSE_SHEET = [420, 380]
const peelCard = [360, 420]
const out = new THREE.Vector3()
const CASES = [
  { scene: 'genie, scheda window with loop', ...genieFlight(465, 345, -99, -424, 5, 52) },
  { scene: 'genie, quadrato window', ...genieFlight(241, 261, 205, -470, 5, 0) },
  {
    scene: 'gpu-studio genie',
    size: studioGenie.GENIE_WINDOW_SIZE,
    segments: studioGenie.GENIE_WINDOW_MESH,
    place: (x, y) => genie.genieWarp(x / 340, y / 220, 0.4, { ...genie.GENIE_DEFAULTS, w: 340, h: 220, dockX: 112, dockY: -230, slotHalf: 34 }),
  },
  {
    scene: 'dense sheet, bent at every vertex',
    size: DENSE_SHEET,
    segments: [220, 200],
    place: (x, y) => ({ x, y, z: 6 * Math.sin(x / 9) * Math.cos(y / 11) }),
  },
  tearSheet('tear planner', page.FULL_SHEET),
  tearSheet('tear planner, compact sheet', page.COMPACT_SHEET),
  {
    scene: 'frontier peel',
    size: peelCard,
    segments: peel.peelMeshSegments(...peelCard),
    place: (x, y) => peel.evaluatePeelPoint(x, y, { width: peelCard[0], height: peelCard[1], amount: 0.54, angleRad: 0.46, radiusPx: peel.peelRadiusPx(peelCard[0]) }),
  },
  {
    scene: 'postcard paper',
    size: [paper.PAPER_WIDTH, paper.PAPER_HEIGHT],
    segments: [paper.PAPER_COLUMNS, paper.PAPER_ROWS],
    place: (x, y) => paper.paperPoint(x, y, { amount: 1, bow: 0.6, curlA: 2.85, curlB: 1.1, twist: 0.75, ripple: 1, time: 0.3 }),
  },
  {
    scene: 'review note, wrapped, with normals',
    size: [notes.NOTE_W, notes.NOTE_H],
    segments: notes.NOTE_MESH_SEGMENTS,
    normals: true,
    place: (x, y) => {
      notes.wrappedPoint(notes.onBody(x), notes.onBody(y), notes.onBody(notes.NOTE_W), notes.onBody(notes.NOTE_H), { theta: 0.5, s: 120 }, out)
      return { x: out.x, y: out.y, z: out.z }
    },
  },
  {
    scene: 'review note, peeling, with normals',
    size: [notes.NOTE_W, notes.NOTE_H],
    segments: notes.NOTE_MESH_SEGMENTS,
    normals: true,
    place: (x, y) => {
      notes.peeledPoint(notes.onBody(x), notes.onBody(y), notes.onBody(notes.NOTE_W), notes.onBody(notes.NOTE_H), { theta: 0.5, s: 120 }, 0.55, out)
      return { x: out.x, y: out.y, z: out.z }
    },
  },
]

// The /gpu Surface's own vertex layout, for counts and cuts alike.
function surfacePlane(size, segments) {
  const columns = plane.segmentCuts(segments[0], 'columns')
  const rows = plane.segmentCuts(segments[1], 'rows')
  const lay = () => plane.buildPlaneArrays(size[0], size[1], plane.planeTicks(columns, size[0], 0), plane.planeTicks(rows, size[1], 0))
  const build = timed(lay)
  const arrays = lay()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(arrays.positions, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(arrays.uvs, 2))
  geometry.setIndex(new THREE.BufferAttribute(arrays.indices, 1))
  return { geometry, cells: [columns.length + 1, rows.length + 1], build }
}

function timed(once) {
  const first = performance.now()
  once(0)
  const firstMs = Number((performance.now() - first).toFixed(3))
  for (let i = 0; i < 50; i++) once(i)
  const times = []
  for (let i = 0; i < REPEATS; i++) {
    const t0 = performance.now()
    once(i)
    times.push(performance.now() - t0)
  }
  times.sort((a, b) => a - b)
  return { firstMs, medianMs: Number(times[Math.floor(times.length / 2)].toFixed(3)), p95Ms: Number(times[Math.floor(times.length * 0.95)].toFixed(3)) }
}

const results = CASES.map(({ scene, size, segments, place, normals = false }) => {
  const { geometry, cells, build } = surfacePlane(size, segments)
  const position = geometry.getAttribute('position')
  const deformTo = (at) => {
    const before = position.version
    deform.deformSurfaceGeometry(geometry, size, at)
    if (normals && position.version !== before) geometry.computeVertexNormals()
  }
  const shifted = (shift) => (x, y, i) => {
    const p = place(x, y, i)
    return { x: p.x, y: p.y, z: (p.z ?? 0) + shift }
  }
  const poses = [shifted(0), shifted(0.5)]
  const directions = normalLaw.createPlaneNormals(cells[0] + 1, cells[1] + 1)
  return {
    scene,
    cells,
    vertices: position.count,
    build,
    rest: timed(() => deformTo(place)),
    moving: timed((i) => deformTo(poses[i % 2])),
    finishDirections: timed(() => directions.update(position.array)),
  }
})
console.log(JSON.stringify({ probe: 'deform-mesh-cost', repeats: REPEATS, results }, null, 2))
