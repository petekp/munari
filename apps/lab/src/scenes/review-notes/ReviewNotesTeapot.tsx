// Review teapot — a stoneware teapot turned on a lathe, standing on a
// cast-iron banding wheel. Procedural, so no model licence is involved.
// The wheel coasts with friction after a flick; the notes ride its group.
// Ownership: this file owns the meshes, the lights, the wheel's spin, the
// stand's fit to the stage and the search for a free spot on the body; the
// board owns the spin state the page writes into, and reviewNotesShape.ts
// the spout and handle.

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { useCanvasFrame } from '@petepetrash/munari'
import * as THREE from 'three'
import { ClippingGroup } from 'three/webgpu'
import { BODY, FOOT_PROFILE, KNOB_PROFILE, LID_PROFILE, bodyArcAtHeight, clampAnchor, freeAnchor, onBody, TEAPOT_SCALE, wrappedPoint, type BodyAnchor, type Footprint } from './reviewNotesLaw'
import { HANDLE_CURVE, HANDLE_RADIUS, hiddenGlaze, SPOUT_CURVE, spoutRadius, taperedTube } from './reviewNotesShape'
import type { Board } from './reviewNotesBoard'

// A cast-iron wheel's coast-down: velocity halves in about 0.8 s.
const SPIN_DECAY_S = 1.15
// Turning to a note: the remaining angle shrinks by e every 1/6 s.
const TURN_RATE = 6

const WHEEL_RADIUS = 236
const WHEEL_TOP = -2

function lathe(profile: readonly (readonly [number, number])[] | readonly THREE.Vector2[], segments = 160): THREE.LatheGeometry {
  const points = profile.map(p => p instanceof THREE.Vector2 ? p : new THREE.Vector2(p[0], p[1]))
  const geometry = new THREE.LatheGeometry(points, segments)
  geometry.computeVertexNormals()
  return geometry
}

/** The machined top of the wheel: turning grooves and a degree ring. */
function wheelTexture(): THREE.CanvasTexture {
  const size = 1024
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')
  if (!g) throw new Error('2D canvas unavailable for the banding wheel texture')
  const c = size / 2
  g.fillStyle = '#4a4b4d'
  g.fillRect(0, 0, size, size)
  for (let r = 4; r < c; r += 3) {
    g.strokeStyle = `rgba(255,255,255,${0.025 + 0.03 * Math.abs(Math.sin(r * 0.37))})`
    g.lineWidth = 1
    g.beginPath(); g.arc(c, c, r, 0, Math.PI * 2); g.stroke()
  }
  g.strokeStyle = 'rgba(236,232,222,0.7)'
  for (let d = 0; d < 360; d += 5) {
    const a = (d * Math.PI) / 180
    const long = d % 30 === 0
    const r0 = c - 10, r1 = c - (long ? 34 : 22)
    g.lineWidth = long ? 3 : 1.5
    g.beginPath()
    g.moveTo(c + Math.sin(a) * r0, c - Math.cos(a) * r0)
    g.lineTo(c + Math.sin(a) * r1, c - Math.cos(a) * r1)
    g.stroke()
    if (long) {
      g.save()
      g.translate(c + Math.sin(a) * (c - 56), c - Math.cos(a) * (c - 56))
      // Numerals stand with their feet to the rim, so the ones nearest the viewer read upright.
      g.rotate(a + Math.PI)
      g.fillStyle = 'rgba(236,232,222,0.8)'
      g.font = '600 22px "Courier Prime", monospace'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(String(d), 0, 0)
      g.restore()
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

export function Teapot({ board }: { board: Board }) {
  const turntable = useRef<THREE.Group>(null)
  const body = useRef<THREE.Mesh>(null)
  const spout = useRef<THREE.Mesh>(null)
  const handle = useRef<THREE.Mesh>(null)
  const lid = useRef<THREE.Mesh>(null)
  const geometry = useMemo(() => {
    const wheelTop = new THREE.CircleGeometry(WHEEL_RADIUS, 128).rotateX(-Math.PI / 2)
    return {
      foot: lathe(FOOT_PROFILE),
      body: lathe(BODY.points, 192),
      lid: lathe(LID_PROFILE),
      knob: lathe(KNOB_PROFILE, 64),
      spout: taperedTube(SPOUT_CURVE, spoutRadius),
      handle: new THREE.TubeGeometry(HANDLE_CURVE, 64, HANDLE_RADIUS, 24, false),
      wheelTop,
      wheelRim: new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS - 6, 20, 128, 1, true),
      wheelBase: new THREE.CylinderGeometry(132, 156, 36, 96),
      wheelSpindle: new THREE.CylinderGeometry(30, 30, 40, 32),
    }
  }, [])
  const materials = useMemo(() => ({
    // Kaki: an iron-saturated tenmoku that fires to persimmon rust, light
    // enough for the key light to show the belly's curve.
    glaze: new THREE.MeshPhysicalMaterial({ color: '#8a4424', roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.18, metalness: 0 }),
    rim: new THREE.MeshPhysicalMaterial({ color: '#5a2e17', roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
    bisque: new THREE.MeshStandardMaterial({ color: '#c7ae8b', roughness: 0.92 }),
    wheel: new THREE.MeshStandardMaterial({ map: wheelTexture(), roughness: 0.55, metalness: 0.55 }),
    iron: new THREE.MeshStandardMaterial({ color: '#3a3b3d', roughness: 0.6, metalness: 0.6 }),
  }), [])
  useEffect(() => () => {
    for (const g of Object.values(geometry)) g.dispose()
    for (const m of Object.values(materials)) { m.dispose(); if ('map' in m && m.map) m.map.dispose() }
  }, [geometry, materials])

  const invalidate = useThree(s => s.invalidate)
  useEffect(() => {
    board.turntable = turntable.current
    board.body = body.current
    board.hitTargets = [body.current, spout.current, handle.current, lid.current].filter((o): o is THREE.Mesh => o !== null)
    board.fittings = [...hiddenGlaze(geometry.spout), ...hiddenGlaze(geometry.handle)]
    board.wake = invalidate
    return () => { board.turntable = null; board.body = null; board.hitTargets = []; board.fittings = []; board.wake = null }
  }, [board, geometry, invalidate])

  useCanvasFrame((state, dt) => {
    const spin = board.spin
    if (!spin.dragging && spin.target !== null) {
      const remaining = spin.target - spin.angle
      spin.angle += remaining * (1 - Math.exp(-dt * TURN_RATE))
      spin.velocity = 0
      if (Math.abs(remaining) < 0.0005) { spin.angle = spin.target; spin.target = null }
    } else if (!spin.dragging) {
      spin.angle += spin.velocity * dt
      spin.velocity *= Math.exp(-dt / SPIN_DECAY_S)
      if (Math.abs(spin.velocity) < 0.002) spin.velocity = 0
    }
    if (turntable.current) turntable.current.rotation.y = spin.angle
    board.onWheelTurn?.()
    const coasting = spin.target !== null || spin.velocity !== 0
    if (coasting && !spin.dragging) state.invalidate()
  })

  return (
    <group ref={turntable} scale={TEAPOT_SCALE}>
      <mesh geometry={geometry.foot} material={materials.bisque} castShadow receiveShadow />
      <mesh ref={body} geometry={geometry.body} material={materials.glaze} castShadow receiveShadow />
      <mesh ref={lid} geometry={geometry.lid} material={materials.rim} castShadow />
      <mesh geometry={geometry.knob} material={materials.glaze} castShadow />
      <mesh ref={spout} geometry={geometry.spout} material={materials.glaze} castShadow receiveShadow />
      <mesh ref={handle} geometry={geometry.handle} material={materials.glaze} castShadow receiveShadow />
      <mesh geometry={geometry.wheelTop} material={materials.wheel} position-y={WHEEL_TOP} receiveShadow />
      <mesh geometry={geometry.wheelRim} material={materials.iron} position-y={WHEEL_TOP - 10} />
      <mesh geometry={geometry.wheelSpindle} material={materials.iron} position-y={WHEEL_TOP - 40} />
      <mesh geometry={geometry.wheelBase} material={materials.iron} position-y={WHEEL_TOP - 72} receiveShadow />
    </group>
  )
}

const _ray = new THREE.Raycaster()
const _ndc = new THREE.Vector2()
const _inverse = new THREE.Matrix4()

const widest = BODY.points.reduce((a, b) => (b.x > a.x ? b : a))
/** The middle of the body's widest ring as it faces the viewer, in the stand's frame. */
const BELLY = new THREE.Vector3(0, widest.y, widest.x).multiplyScalar(TEAPOT_SCALE)
/** The neck, in the stand's frame. Nearer the axis, on the lid, a few px of a
 *  drag would turn the pot right round. */
const MIN_GRAB_RADIUS = BODY.points[BODY.points.length - 1].x * TEAPOT_SCALE
/** Radians; small enough that a ring's front moves straight sideways. */
const SMALL_TURN = 0.001

/** Space kept between the stand, swept through a full turn, and the stage's edge, in CSS px. */
const STAGE_MARGIN = 24
/** The stand shrinks no further than this, so a note's 12.5 px text on the
 *  body stays above 9 px; under it the stage clips the stand instead. */
const MIN_FIT = 0.75

/** Height of one band of the swept profile, in model units. */
const PROFILE_BAND = 4
/** Points measured around each band's ring. Seen off the camera's axis, a
 *  tilted ring reaches farthest between its four axis points: sampling only
 *  those read the right reach up to 13% short. */
const RING_SAMPLES = 32

/** The wheel and teapot swept through a full turn, in the stand's frame: the
 *  widest radius in each band of height. A bounding box's corners would
 *  overstate a round wheel's reach by up to √2, and a tilted cylinder would
 *  give the lid the wheel's depth. */
function sweptProfile(turntable: THREE.Object3D): { y: number; r: number }[] {
  const bands = new Map<number, number>()
  const v = new THREE.Vector3()
  for (const child of turntable.children) {
    if (!(child instanceof THREE.Mesh)) continue
    child.updateMatrix()
    const position = child.geometry.getAttribute('position')
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(child.matrix)
      const band = Math.round(v.y / PROFILE_BAND)
      bands.set(band, Math.max(bands.get(band) ?? 0, Math.hypot(v.x, v.z)))
    }
  }
  const k = turntable.scale.x
  return [...bands].map(([band, r]) => ({ y: band * PROFILE_BAND * k, r: r * k }))
}

/** How far the full-size stand reaches from its origin on the canvas, in px,
 *  and the stage, canvas and camera it was measured for. */
interface Reach {
  cx: number; cy: number; canvasWidth: number; canvasHeight: number; distance: number; zoom: number
  left: number; right: number; up: number; down: number
}

const _point = new THREE.Vector3()
const _place = new THREE.Vector3()
const _unit = new THREE.Vector3(1, 1, 1)
const _fullSize = new THREE.Matrix4()

/** How far each band's ring reaches past the stand's origin on the canvas,
 *  measured through `_fullSize`. */
function measureReach(swept: readonly { y: number; r: number }[], camera: THREE.Camera, c: DOMRect, originX: number, originY: number) {
  let left = 0, right = 0, up = 0, down = 0
  for (const { y, r } of swept) for (let i = 0; i < RING_SAMPLES; i++) {
    const a = (i / RING_SAMPLES) * Math.PI * 2
    _point.set(Math.cos(a) * r, y, Math.sin(a) * r).applyMatrix4(_fullSize).project(camera)
    const x = (_point.x + 1) / 2 * c.width, py = (1 - _point.y) / 2 * c.height
    left = Math.max(left, originX - x); right = Math.max(right, x - originX)
    up = Math.max(up, originY - py); down = Math.max(down, py - originY)
  }
  return { left, right, up, down }
}

/** Keeps the stand off the thread, which lies left of the stage or below it:
 *  `left` and `bottom` pass through the camera and those two stage edges. */
function clipToStage([left, bottom]: readonly THREE.Plane[], camera: THREE.Camera, stage: DOMRect, canvas: DOMRect) {
  // One world unit is one CSS px at z = 0 (CameraRig).
  const x = stage.left - canvas.left - canvas.width / 2
  const y = canvas.height / 2 - (stage.bottom - canvas.top)
  const distance = camera.position.z
  left.setFromNormalAndCoplanarPoint(_point.set(distance, 0, x).normalize(), camera.position)
  bottom.setFromNormalAndCoplanarPoint(_point.set(0, distance, y).normalize(), camera.position)
}

/** Stands the teapot in the middle of the stage column, tipped toward the
 *  viewer so the lid and the wheel's degree ring read, and scaled down to
 *  fit a stage too small for it. Under MIN_FIT the stage's edge cuts it. */
export function Stand({ stageRef, board, children }: { stageRef: React.RefObject<HTMLElement | null>; board: Board; children: React.ReactNode }) {
  const group = useRef<THREE.Group>(null)
  const profile = useRef<{ y: number; r: number }[] | null>(null)
  const reach = useRef<Reach | null>(null)
  const clip = useMemo(() => Object.assign(new ClippingGroup(), { clippingPlanes: [new THREE.Plane(), new THREE.Plane()] }), [])
  const canvas = useThree(s => s.gl.domElement)
  const camera = useThree(s => s.camera)
  const invalidate = useThree(s => s.invalidate)
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const observer = new ResizeObserver(() => invalidate())
    observer.observe(stage)
    return () => observer.disconnect()
  }, [stageRef, invalidate])
  useFrame(() => {
    const stage = stageRef.current
    const stand = group.current
    if (!stage || !stand) return
    if (!profile.current && board.turntable) profile.current = sweptProfile(board.turntable)
    const swept = profile.current
    if (!swept) return
    const r = stage.getBoundingClientRect(), c = canvas.getBoundingClientRect()
    clipToStage(clip.clippingPlanes, camera, r, c)
    const cx = r.left + r.width / 2 - c.left - c.width / 2
    const cy = c.height / 2 - (r.top + r.height * 0.6 - c.top)
    _place.set(cx, cy - 40, 0)
    // Measured on a full-size copy of the stand's matrix, so the live group
    // changes only once, to its fitted scale.
    _fullSize.compose(_place, stand.quaternion, _unit)
    if (stand.parent) _fullSize.premultiply(stand.parent.matrixWorld)
    _point.set(0, 0, 0).applyMatrix4(_fullSize).project(camera)
    const originX = (_point.x + 1) / 2 * c.width, originY = (1 - _point.y) / 2 * c.height
    const zoom = camera.projectionMatrix.elements[5]
    const known = reach.current
    const fresh = known !== null && known.cx === cx && known.cy === cy && known.canvasWidth === c.width && known.canvasHeight === c.height && known.distance === camera.position.z && known.zoom === zoom
    const measured = fresh ? known : { cx, cy, canvasWidth: c.width, canvasHeight: c.height, distance: camera.position.z, zoom, ...measureReach(swept, camera, c, originX, originY) }
    reach.current = measured
    const { left, right, up, down } = measured
    const fit = Math.min(1,
      (originX - (r.left - c.left) - STAGE_MARGIN) / left,
      (r.right - c.left - originX - STAGE_MARGIN) / right,
      (originY - (r.top - c.top) - STAGE_MARGIN) / up,
      (r.bottom - c.top - originY - STAGE_MARGIN) / down)
    const scale = Math.max(MIN_FIT, fit)
    if (stand.position.equals(_place) && stand.scale.x === scale) return
    stand.position.copy(_place)
    stand.scale.setScalar(scale)
    // The body finder raycasts later in this frame, before the render would update these.
    stand.updateMatrixWorld()
  })
  return (
    <group ref={group} rotation-x={0.22}>
      <primitive object={clip}>{children}</primitive>
    </group>
  )
}

/** Finds the glazed body under the held note's pointer each frame. A note
 *  lands on the nearest glaze the spout and handle leave bare. */
export function BodyFinder({ board, noteWidth, noteHeight }: { board: Board; noteWidth: number; noteHeight: number }) {
  const camera = useThree(s => s.camera)
  const size = useThree(s => s.size)
  const canvas = useThree(s => s.gl.domElement)
  useEffect(() => {
    board.project = (id, x, y) => {
      const anchor = board.notes.get(id)?.anchor
      if (!anchor || !board.turntable) return null
      const p = wrappedPoint(onBody(x), onBody(y), onBody(noteWidth), onBody(noteHeight), anchor, new THREE.Vector3()).applyMatrix4(board.turntable.matrixWorld).project(camera)
      const c = canvas.getBoundingClientRect()
      return { x: c.left + (p.x + 1) / 2 * c.width, y: c.top + (1 - p.y) / 2 * c.height }
    }
    return () => { board.project = null }
  }, [board, camera, canvas, noteWidth, noteHeight])
  useEffect(() => {
    const w = onBody(noteWidth), h = onBody(noteHeight)
    // The nearest spot to `wanted` clear of the spout, the handle, and every note on the body or landing there.
    const free = (wanted: BodyAnchor) => {
      const notes = [...board.notes.values()].filter(note => note.phase === 'landing' || note.phase === 'stuck').flatMap((note): Footprint[] => note.anchor ? [{ anchor: note.anchor, w, h }] : [])
      return freeAnchor(clampAnchor(wanted, h), [...board.fittings, ...notes], w, h)
    }
    board.hitAt = (x, y) => {
      if (!board.turntable || !board.body) return null
      _ndc.set((x / size.width) * 2 - 1, -(y / size.height) * 2 + 1)
      _ray.setFromCamera(_ndc, camera)
      const first = _ray.intersectObjects(board.hitTargets, false)[0]
      if (!first || first.object !== board.body) return null
      _inverse.copy(board.turntable.matrixWorld).invert()
      const local = first.point.clone().applyMatrix4(_inverse)
      return free({ theta: Math.atan2(local.x, local.z), s: bodyArcAtHeight(local.y) })
    }
    // Azimuth `-angle` faces the viewer (see turnToFace); half the profile is the belly's middle.
    board.frontAt = () => board.body ? free({ theta: -board.spin.angle, s: BODY.length / 2 }) : null
    return () => { board.hitAt = null; board.frontAt = null }
  }, [board, camera, size, noteWidth, noteHeight])
  useEffect(() => {
    const ringFrontX = (stand: THREE.Object3D, y: number, radius: number, turn: number) =>
      new THREE.Vector3(Math.sin(turn) * radius, y, Math.cos(turn) * radius).applyMatrix4(stand.matrixWorld).project(camera).x
    board.turnPerPxAt = (clientX, clientY) => {
      const { turntable } = board
      const stand = turntable?.parent
      if (!turntable || !stand) return 0
      const c = canvas.getBoundingClientRect()
      _ndc.set(((clientX - c.left) / c.width) * 2 - 1, 1 - ((clientY - c.top) / c.height) * 2)
      _ray.setFromCamera(_ndc, camera)
      const hit = _ray.intersectObjects(turntable.children, false)[0]
      const at = hit ? stand.worldToLocal(hit.point.clone()) : BELLY
      const radius = Math.max(MIN_GRAB_RADIUS, Math.hypot(at.x, at.z))
      const px = (ringFrontX(stand, at.y, radius, SMALL_TURN) - ringFrontX(stand, at.y, radius, 0)) / 2 * c.width
      return SMALL_TURN / px
    }
    return () => { board.turnPerPxAt = null }
  }, [board, camera, canvas])
  useFrame(() => {
    const held = [...board.notes.values()].some(note => note.phase === 'held')
    board.hit = held ? board.hitAt?.(board.pointer.x, board.pointer.y) ?? null : null
  })
  return null
}

/** Studio light: a raking key from the left, so the belly shades across each note, and a cool rim from behind right. */
export function StudioLights() {
  return (
    <>
      <hemisphereLight args={['#fbf7ef', '#8f8170', 1.1]} />
      <directionalLight
        position={[-980, 760, 520]}
        intensity={2.9}
        color="#fff5e6"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-640}
        shadow-camera-right={640}
        shadow-camera-top={640}
        shadow-camera-bottom={-640}
        shadow-camera-near={100}
        shadow-camera-far={3000}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[700, 380, -620]} intensity={1.6} color="#dfe8ff" />
      <pointLight position={[240, 520, 520]} intensity={0.25} distance={0} decay={0} color="#ffffff" />
    </>
  )
}
