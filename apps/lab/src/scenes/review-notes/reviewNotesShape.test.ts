import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createBoard } from './reviewNotesBoard'
import { BODY, bodyAt, clampAnchor, freeAnchor, NOTE_H, NOTE_W, onBody, type BodyAnchor, type Footprint } from './reviewNotesLaw'
import { HANDLE_CURVE, HANDLE_RADIUS, hiddenGlaze, SPOUT_CURVE, spoutRadius, taperedTube } from './reviewNotesShape'
import { NOTES } from './ReviewNotesThread'

const w = onBody(NOTE_W), h = onBody(NOTE_H)
const fittings = [...hiddenGlaze(taperedTube(SPOUT_CURVE, spoutRadius)), ...hiddenGlaze(new THREE.TubeGeometry(HANDLE_CURVE, 64, HANDLE_RADIUS, 24, false))]
const seeds = NOTES.flatMap(spec => spec.pinAt ? [{ id: spec.id, anchor: clampAnchor(spec.pinAt, h) }] : [])
const footprint = (anchor: BodyAnchor): Footprint => ({ anchor, w, h })

describe('review notes on the teapot', () => {
  it('moves a note the spout buries off the spout', () => {
    const buried = clampAnchor({ theta: 1.2, s: 196 }, h)
    const placed = freeAnchor(buried, fittings, w, h)
    expect(placed.theta).toBeLessThan(buried.theta)
  })

  it('pins each opening note on bare glaze, clear of the other', () => {
    expect(seeds).toHaveLength(2)
    for (const seed of seeds) {
      const others = [...fittings, ...seeds.filter(other => other !== seed).map(other => footprint(other.anchor))]
      expect(freeAnchor(seed.anchor, others, w, h), seed.id).toEqual(seed.anchor)
    }
  })

  it('leaves a spot facing the viewer at the opening turn of the wheel', () => {
    const facing = -createBoard().spin.angle
    const middle = BODY.length / 2
    const spot = freeAnchor(clampAnchor({ theta: facing, s: middle }, h), [...fittings, ...seeds.map(seed => footprint(seed.anchor))], w, h)
    expect(Math.abs(spot.theta - facing) * bodyAt(middle).r).toBeLessThan(10)
    expect(Math.abs(spot.s - middle)).toBeLessThan(40)
  })
})
