// Letter effects — the per-letter uniform buffer a scene letter writes each
// frame, and the two writers that fill its substance and strike rings.
//
// The buffer carries finished numbers: trims and gates are folded in here so
// the shader (logoNodes) stays a pure consumer. LogoScene owns when each
// writer runs.

import * as THREE from 'three'
import { WEAVE, lightDir, strikeSlot, type LetterPose, type LogoKnobs } from './logoLaw'
import type { LogoMaterialSpec } from './logoNodes'

export interface LetterFx {
  /** The letter's world rotation, for lifting normals into the studio. */
  quat: THREE.Vector4
  /** Unit direction of screen travel (prism disperses along it). */
  velDir: THREE.Vector2
  /** gloss × cooled amplitude — the shaded-substance mix; 0 for ink. */
  fx: number
  /** The weave's orbit radius in em (the material folds in font px). */
  jelly: number
  /** Prism offset in CSS px (the material converts to texels). */
  prism: number
  /** Relief AMOUNT, not a peak height: the gain on the height field,
   *  referenced to RELIEF_REF = 22 (logoNodes). The px the sheet
   *  actually rises is `relief / 22 × dome × (shoulder × 9.6 + pillow ×
   *  51.2)` at full coverage, so it is per-material — balloon at the
   *  default 22 already domes 83 px. */
  relief: number
  /** 0..1 — the share of `relief` the mesh carries; the rest is bump. */
  body: number
  /** Extrusion depth in CSS px; 0 collapses every wall to a line. */
  slab: number
  /** Field weights (MATERIAL_PARAMS): fine-gradient shoulder, coarse-
   *  gradient pillow, and the overall height-to-normal gain. The field
   *  SCALES live in the blur pyramid (logoFields), not here. */
  shoulder: number
  pillow: number
  dome: number
  /** Numeric selector into LOGO_MATERIALS; the shader receives it as materialIndex. */
  materialIndex: number
  /** The rest of the deck row — surface response and pop channels —
   *  with the panel's trims already folded in, so the shader stays a
   *  pure consumer of finished numbers. */
  rough: number
  metal: number
  sss: number
  crinkle: number
  sheen: number
  irid: number
  glow: number
  /** The lighting rig — global to the word, but fed per letter like
   *  any other uniform: the key's world direction from the two
   *  position dials, then the studio's five gains. */
  light: THREE.Vector3
  key: number
  keySoft: number
  fill: number
  room: number
  front: number
  /** The motion rig: the weave's dials (the material folds them with
   *  the font size), the strike buffer (plane px, birth seconds on
   *  the `time` uniform's clock, power), and the folded gates for
   *  rings and travel stretch. */
  waveScale: number
  waveSpeed: number
  waveDir: THREE.Vector2
  /** The letter's center in the shared word frame, px — the weave's
   *  phases are continuous across the word, one sea for six letters. */
  waveOrigin: THREE.Vector2
  ripples: THREE.Vector4[]
  ripAmp: number
  stretch: number
}

/** The latest tap, routed by LogoScene to exactly one letter: seq
 *  bumps on every hit, and the letter named by `i` consumes it. */
export interface Strike {
  i: number
  x: number
  y: number
  seq: number
}

/** The substance half of the fx buffer: what the letter is MADE of, and
 *  how much of that the material gate is letting through this frame. Ink
 *  (material 0) is the page's own look, so every term of it stays zero. */
export function writeMaterialEffects(
  fx: LetterFx,
  p: LetterPose,
  k: LogoKnobs,
  par: LogoMaterialSpec,
  gs: number,
  amp: number,
  sp: number,
  dt: number,
  fresh: boolean,
) {
  fx.materialIndex = p.materialIndex
  fx.fx = p.materialIndex === 0 ? 0 : k.gloss * gs
  // The weave, in em (the material lands it as px): one STEADY sea.
  // Excitation never scales it — the beat excites some letter every
  // second or two, and a sea that pumps with it reads as erratic
  // shaking, not a wave (2026-08-14). A strike answers through the
  // rings instead, which a hand can aim.
  //
  // The material's softness rides a FLOOR, the same shape rings use:
  // most of the deck is stiff (chrome 0.12, enamel 0.1), and a sea
  // that skips two thirds of the word is not a sea. Softness scales
  // the remainder, so gummy still rolls deeper than chrome. Ink is
  // the page's own look and never moves at all.
  //
  // On the MATERIAL GATE (gs), not raw progress: standing substance
  // motion must freeze back to ink before touchdown, the way light
  // and relief do. The surge moves real ink, and riding raw
  // progress broke the crossing gate's 1.5 px budget (2026-08-14).
  fx.jelly =
    p.materialIndex === 0
      ? 0
      : k.jelly * gs * (WEAVE.floor + (1 - WEAVE.floor) * par.jelly) * WEAVE.amp
  fx.prism = k.prism * amp * par.prism * Math.min(sp / 300, 1) * 2.6
  // Body on the same gate as light. Relief and extrusion are geometry,
  // and geometry near a swap drags the ink mask exactly the way
  // substance light does — a sheet pushed toward the camera grows the
  // letter by perspective alone. So the letter lifts flat, inflates
  // once it is clear of the page, and deflates before it lands.
  // Relief scales by the material's own dome, so a balloon puffs and a
  // neon tube stays a tube.
  // NOT scaled by par.dome here — the shader's height description owns
  // that (dome), and folding it in twice is exactly the two-numbers-
  // for-one-surface mistake this refactor removes.
  fx.relief = p.materialIndex === 0 ? 0 : k.relief * gs
  fx.body = k.body
  // The slab chases its target through an asymmetric ease: melting
  // (stale outline, or a material that carries none) is near-immediate,
  // re-forming takes long enough to read as the letter setting. The
  // snap to exact zero is for the handoff identity — an exponential
  // never arrives on its own, and the swap needs the walls at
  // literally no area.
  const slabWant = p.materialIndex === 0 || !fresh ? 0 : k.extrude * gs
  const eased =
    fx.slab + (slabWant - fx.slab) * (1 - Math.exp(-dt / (slabWant < fx.slab ? 0.05 : 0.14)))
  fx.slab = eased < 0.01 ? 0 : eased
  fx.shoulder = par.shoulder
  fx.pillow = par.pillow
  fx.dome = par.dome
  // The surface, trims folded in HERE so the shader stays a pure
  // consumer. Polish walks roughness matte ↔ mirror around the deck
  // value (1 is identity); the floor matches the shader's numeric
  // one. The channel trims scale what a material already has — a
  // material whose row carries zero stays zero at any trim.
  fx.rough = Math.min(Math.max(par.rough * (2 - k.polish), 0.03), 1)
  fx.metal = par.metal
  fx.sss = par.sss
  fx.crinkle = par.crinkle
  fx.sheen = par.sheen * k.sheen
  fx.irid = par.irid * k.irid
  fx.glow = par.glow * k.glow
  // The rig, straight off the dials — direction from the yaw/pitch
  // pair (lightDir, the same law as WORLD_LIGHT's default), gains
  // verbatim.
  const [lx, ly, lz] = lightDir(k.lightYaw, k.lightPitch)
  fx.light.set(lx, ly, lz)
  fx.key = k.key
  fx.keySoft = k.keySoft
  fx.fill = k.fill
  fx.room = k.room
  fx.front = k.front
}

export function strikeRing(fx: LetterFx, x: number, y: number, t: number, power: number) {
  fx.ripples[strikeSlot(fx.ripples.map((r) => r.z))].set(x, y, t, power)
}
