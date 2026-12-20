import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MESH_TOLERANCE_PX, largestMeshGap, largestTriangleGap, type MeshPlace } from './meshGap'
import { DIELINE_H, DIELINE_W, createDielineCrossGeometry, foldDielinePoint } from '../scenes/beyond-prototype/beyondDielineLaw'
import { CONCERTINA_H, CONCERTINA_W, createConcertinaGeometry, foldConcertinaPoint } from '../scenes/signature-prototype/signatureConcertinaLaw'
import { evaluatePeelPoint, peelMeshSegments, peelRadiusPx } from '../scenes/frontier-prototype/frontierPeelLaw'
import { GENIE_DEFAULTS, genieMeshSegments, genieWarp } from '../scenes/genie/genieLaw'
import { GENIE_KNOB_GROUPS, genieTuning } from '../scenes/genie/genieTuning'
import { SEAM_CURL, SEAM_MESH_SEGMENTS, curlPlace } from '../scenes/home/homeSeamCurlLaw'
import { PAPER_COLUMNS, PAPER_HEIGHT, PAPER_ROWS, PAPER_WIDTH, paperPoint } from '../scenes/light/lightPaperLaw'
import { NOTE_H, NOTE_MESH_SEGMENTS, NOTE_W, onBody, peeledPoint, wrappedPoint } from '../scenes/review-notes/reviewNotesLaw'
import { foldPoint, solveFold, tearSheetMeshSegments } from '../scenes/tear-planner/tearPlannerFoldLaw'
import { COMPACT_SHEET, FULL_SHEET } from '../scenes/tear-planner/TearPlannerPage'
import { GENIE_WINDOW_MESH, GENIE_WINDOW_SIZE } from '../scenes/gpu-studio/gpuStudioGenie'
import { FISHEYE_SIZE, fisheyeRow } from '../scenes/gpu-studio/gpuStudioFisheye'
import { FISHEYE_DEFAULTS, fisheyeSlope } from '../scenes/fisheye/fisheyeLaw'
import * as THREE from 'three'
import type { SurfaceSegmentAxis } from '@petepetrash/munari/gpu'

const SRC = join(import.meta.dirname, '..')

const loopKnob = GENIE_KNOB_GROUPS.flatMap((group) => group.knobs).find((knob) => knob.key === 'loopRadius')
if (!loopKnob) throw new Error('the genie tweaks have no loopRadius knob')
const LOOP_RADIUS_LIMITS = [loopKnob.min, -loopKnob.step, loopKnob.step, loopKnob.max]

const MESH_SIZING = {
  'scenes/beyond-prototype/BeyondDieline.tsx': 'createDielineCrossGeometry',
  'scenes/fisheye/Fisheye.tsx': 'fisheyeMeshSegments',
  'scenes/genie/genieSheetDeform.ts': 'genieMeshSegments',
  'scenes/frontier-prototype/FrontierPeel.tsx': 'peelMeshSegments',
  'scenes/gpu-studio/gpuStudioFisheye.tsx': 'fisheyeMeshSegments',
  'scenes/gpu-studio/gpuStudioGenie.tsx': 'genieMeshSegments',
  'scenes/home/HomeSeam.tsx': 'SEAM_MESH_SEGMENTS',
  'scenes/postcard/PostcardMesh.tsx': 'PAPER_COLUMNS',
  'scenes/review-notes/ReviewNotesNoteMesh.tsx': 'NOTE_MESH_SEGMENTS',
  'scenes/signature-prototype/SignatureConcertina.tsx': 'createConcertinaGeometry',
  'scenes/slider/Slider.tsx': 'fisheyeMeshSegments',
  'scenes/tear-planner/TearPlanner.tsx': 'tearSheetMeshSegments',
} satisfies Record<string, string>

const NOT_MEASURED = {
  'scenes/why/whySnippets.ts': 'a code sample shown as text',
  'scenes/stress/stressPointer.tsx': 'a fixed bend that checks where a press lands; the page reads one color inside the card and judges no edge',
  'scenes/candidates/suckCopy.material.ts': 'bends vertices in a GPU vertex function with no CPU law',
  'scenes/candidates/suckCopy.material.gen.ts': 'bends vertices in a GPU vertex function with no CPU law',
  'scenes/flight/flightCard.material.gen.ts': 'bends vertices in a GPU vertex function with no CPU law',
  'scenes/gpu-studio/materials/flightCard.material.gen.ts': 'bends vertices in a GPU vertex function with no CPU law',
} satisfies Record<string, string>

const DEFORMS = /deformSurfaceGeometry\s*(\(|<[A-Z])|\.deform\s*\(|deformsVertices: true/
const HARD_CODED_MESH = /segments=\{\[\s*\d|PlaneGeometry\([^)]*,\s*\d+\s*,\s*\d+\s*\)|planeGeometry[^>]*args=\{\[[^\]]*,\s*\d+\s*,\s*\d+\s*\]\}/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

function worstGap(size: readonly [number, number], segments: readonly [SurfaceSegmentAxis, SurfaceSegmentAxis], poses: readonly MeshPlace[]): number {
  return Math.max(...poses.map((place) => largestMeshGap(size, segments, place)))
}

function largestRigidStretch(geometry: THREE.BufferGeometry, size: readonly [number, number], place: MeshPlace): number {
  const uv = geometry.getAttribute('uv')
  const index = geometry.getIndex()
  if (!uv || !index) throw new Error('largestRigidStretch: the geometry needs uv and an index')
  const content = (v: number) => new THREE.Vector3(uv.getX(v) * size[0], (1 - uv.getY(v)) * size[1], 0)
  const placed = (v: number) => {
    const p = content(v)
    const q = place(p.x, p.y, v)
    return new THREE.Vector3(q.x, q.y, q.z ?? 0)
  }
  let largest = 0
  for (let t = 0; t + 2 < index.count; t += 3) {
    const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)]
    for (const [a = 0, b = 0] of [[corners[0], corners[1]], [corners[1], corners[2]], [corners[2], corners[0]]]) {
      largest = Math.max(largest, Math.abs(placed(a).distanceTo(placed(b)) - content(a).distanceTo(content(b))))
    }
  }
  return largest
}

function geometryGap(geometry: THREE.BufferGeometry, size: readonly [number, number], place: MeshPlace): number {
  const uv = geometry.getAttribute('uv')
  const index = geometry.getIndex()
  if (!uv || !index) throw new Error('geometryGap: the geometry needs uv and an index')
  const corners: number[] = []
  for (let v = 0; v < uv.count; v++) corners.push(uv.getX(v) * size[0], (1 - uv.getY(v)) * size[1])
  return largestTriangleGap(corners, index.array, place)
}

describe('every mesh a scene deforms', () => {
  it('is sized from its law, or is not a CPU deform', () => {
    const deforming = sourceFiles(SRC)
      .filter((path) => DEFORMS.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path))
      .sort()
    expect(deforming).toEqual(Object.keys({ ...MESH_SIZING, ...NOT_MEASURED }).sort())
    for (const [path, sizing] of Object.entries(MESH_SIZING)) {
      const source = readFileSync(join(SRC, path), 'utf8')
      expect(source, path).toContain(sizing)
      expect(source.match(HARD_CODED_MESH), path).toBeNull()
    }
  })
})

describe('each scene law stays within the mesh tolerance at its mesh', { timeout: 120_000 }, () => {
  it('genie, over the genie scene\'s windows, docks and loop tweak range, and the gpu-studio window', () => {
    const flights: Array<{ size: readonly [number, number]; docks: number[][]; slots: number[]; loops: number[] }> = [
      { size: [241, 261], docks: [[-250, -280], [250, -280], [-250, -560], [250, -560]], slots: [4, 5.4], loops: [0] },
      { size: [305, 237], docks: [[-250, -270], [250, -270], [250, -560]], slots: [4, 5.4], loops: [0] },
      { size: [465, 345], docks: [[-250, -330], [250, -330], [250, -560]], slots: [4, 5.4], loops: [0, genieTuning.loopRadius, ...LOOP_RADIUS_LIMITS] },
      { size: GENIE_WINDOW_SIZE, docks: [[112, -230], [250, -230], [0, -400]], slots: [20, 34], loops: [GENIE_DEFAULTS.loopRadius] },
    ]
    let worst = 0
    for (const { size, docks, slots, loops } of flights) {
      const [w, h] = size
      for (const loopRadius of loops) {
        const segments = size === GENIE_WINDOW_SIZE ? GENIE_WINDOW_MESH : genieMeshSegments(w, h, loopRadius)
        const poses: MeshPlace[] = []
        for (const [dockX = 0, dockY = 0] of docks) for (const slotHalf of slots) for (let k = 1; k < 20; k++) {
          const params = { ...GENIE_DEFAULTS, w, h, dockX, dockY, slotHalf, loopRadius }
          poses.push((x, y) => genieWarp(x / w, y / h, k / 20, params))
        }
        worst = Math.max(worst, worstGap(size, segments, poses))
      }
    }
    expect(worst).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
  })

  it.each([
    ['full', FULL_SHEET],
    ['compact', COMPACT_SHEET],
  ])('tear planner %s sheet, its corner pulled up and away from a 2 px pull until it tears off', (_name, sheet) => {
    const grab = [sheet.width - 2, sheet.height - 2] as const
    const poses: MeshPlace[] = []
    for (let degrees = 100; degrees <= 170; degrees += 10) {
      let tearFront = sheet.width
      for (let pull = 2; pull <= 700; pull *= 1.4) {
        const angle = (degrees * Math.PI) / 180
        const step = solveFold(grab[0], grab[1], grab[0] + Math.cos(angle) * pull, grab[1] - Math.sin(angle) * pull, tearFront, sheet, true)
        tearFront = step.tearFront
        const { fold } = step
        if (fold) poses.push((x, y) => foldPoint(x, y, fold))
      }
    }
    expect(poses.length).toBeGreaterThan(100)
    expect(worstGap([sheet.width, sheet.height], tearSheetMeshSegments(sheet.width, sheet.height), poses)).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
  })

  it('frontier peel, at the card sizes the stage allows', () => {
    let worst = 0
    for (const [width, height] of [[260, 240], [360, 420], [700, 520]] as const) {
      const radiusPx = peelRadiusPx(width)
      const poses: MeshPlace[] = []
      for (const amount of [0.05, 0.2, 0.54, 0.9, 1]) for (const angleRad of [0.2, 0.46, 0.8, 1.2]) {
        poses.push((x, y) => evaluatePeelPoint(x, y, { width, height, amount, angleRad, radiusPx }))
      }
      worst = Math.max(worst, worstGap([width, height], peelMeshSegments(width, height), poses))
    }
    expect(worst).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
  })

  it('postcard paper, over its curls, bow, twist and ripple', () => {
    const poses: MeshPlace[] = []
    for (const curlA of [1, 2.85]) for (const curlB of [0, 1.1]) for (const bow of [0, 0.6]) for (const twist of [0, 0.75]) for (const ripple of [0, 1]) {
      poses.push((x, y) => paperPoint(x, y, { amount: 1, bow, curlA, curlB, twist, ripple, time: 0.3 }))
    }
    expect(worstGap([PAPER_WIDTH, PAPER_HEIGHT], [PAPER_COLUMNS, PAPER_ROWS], poses)).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
  })

  it('home seam, wherever the seam sits', () => {
    const [w, h] = [440, 140]
    const poses: MeshPlace[] = []
    for (let k = 0; k <= 20; k++) {
      const seam = (w * k) / 20
      poses.push((x, y) => curlPlace(x, y, seam, SEAM_CURL.radius, SEAM_CURL.maxAngle))
    }
    expect(worstGap([w, h], SEAM_MESH_SEGMENTS, poses)).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
  })

  it('a review note wrapped on the body, and peeling off it', () => {
    const out = new THREE.Vector3()
    const toNotePx = 1 / onBody(1)
    const poses: MeshPlace[] = []
    for (const s of [60, 120, 180]) for (const theta of [0, 1]) {
      const anchor = { theta, s }
      poses.push((x, y) => {
        wrappedPoint(onBody(x), onBody(y), onBody(NOTE_W), onBody(NOTE_H), anchor, out)
        return { x: out.x * toNotePx, y: out.y * toNotePx, z: out.z * toNotePx }
      })
      for (let k = 1; k <= 20; k++) poses.push((x, y) => {
        peeledPoint(onBody(x), onBody(y), onBody(NOTE_W), onBody(NOTE_H), anchor, k / 20, out)
        return { x: out.x * toNotePx, y: out.y * toNotePx, z: out.z * toNotePx }
      })
    }
    expect(worstGap([NOTE_W, NOTE_H], NOTE_MESH_SEGMENTS, poses)).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
  })

  it('the dieline, and the concertina, whose law places only panel corners', () => {
    expect(geometryGap(createDielineCrossGeometry(), [DIELINE_W, DIELINE_H], (x, y, v) => foldDielinePoint(x, y, 0.86, v))).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
    const pleats = [0, 0.86, 0.86, 0.86, 0.86, 0]
    expect(largestRigidStretch(createConcertinaGeometry(), [CONCERTINA_W, CONCERTINA_H], (x, y, v) => foldConcertinaPoint(x, y, pleats, v))).toBeLessThanOrEqual(MESH_TOLERANCE_PX)
  })
})

describe('each attribute a scene interpolates across its mesh', () => {
  it('the lens shading slope never jumps, in the fisheye scene or gpu-studio, wherever the focus sits', () => {
    const SAMPLE_PX = 0.01
    const LARGEST_STEP = 0.01
    const [, height] = FISHEYE_SIZE
    const slopes: Array<(y: number, focus: number, amp: number) => number> = [
      (y, focus, amp) => fisheyeSlope(y, focus, amp, FISHEYE_DEFAULTS),
      (y, focus, amp) => fisheyeRow(y, focus, amp).slope,
    ]
    let largest = 0
    for (const slope of slopes) for (const focus of [height / 3, 311, height / 2 + 7.3]) for (const amp of [1.4, FISHEYE_DEFAULTS.amplitude]) {
      let previous = slope(-SAMPLE_PX, focus, amp)
      for (let y = 0; y <= height; y += SAMPLE_PX) {
        const next = slope(y, focus, amp)
        largest = Math.max(largest, Math.abs(next - previous))
        previous = next
      }
    }
    expect(largest).toBeLessThanOrEqual(LARGEST_STEP)
  })
})
