// Marble-hand tuning — the hand's scale, weight and studio light.
//
// The law: the fingertip stays on the browser pointer while every other
// degree of freedom may lag. These numbers only tune the sculpture around
// that fixed point; none can move the hotspot away from the click.
//
// The fault this prevents, 2026-08-30: damping the whole object makes a
// beautiful follower and a false pointer. A fast hand can then be 20–40px
// ahead of the fingertip that appears to own the click.
//
// Ownership: this file owns perceptual scene values. Pointer truth stays in
// MarbleHand.tsx and the source model stays under public/models.


export type MarbleHandFinish = 'marble' | 'chrome'

export interface MarbleHandTuning {
  materialMode: MarbleHandFinish
  scale: number
  mobileScale: number
  heightPx: number
  pressHeightPx: number
  pressPitch: number
  velocityTilt: number
  maxTilt: number
  maxSpin: number
  poseDamping: number
  baseRotation: number
  sculptureRoll: number
  sculpturePitch: number
  motionEnabled: boolean
  keepAbovePage: boolean
  tapEnabled: boolean
  tapIdleDelayMs: number
  tapPeriodMs: number
  tapLiftRad: number
  pinchEnabled: boolean
  pinchIndexRad: number
  pinchThumbRad: number
  stoneColor: string
  veinColor: string
  veinStrength: number
  veinScale: number
  roughness: number
  clearcoat: number
  clearcoatRoughness: number
  envMapIntensity: number
  ior: number
  specularIntensity: number
  chromeRoughness: number
  chromeReflectionIntensity: number
  chromeTint: string
  strokeEnabled: boolean
  strokeWidthPx: number
  strokeColor: string
  strokeOpacity: number
  reflectionFps: number
  ambientIntensity: number
  keyIntensity: number
  lightX: number
  lightY: number
  lightZ: number
  lightColor: string
  exposure: number
  roomBounce: number
  pageLightIntensity: number
  shadowsEnabled: boolean
  shadowIntensity: number
  shadowRadius: number
  shadowMapSize: number
  wavesZoom: number
  wavesWarp: number
  wavesRipple: number
  wavesContrast: number
  wavesShift: number
  wavesSheen: number
  wavesGloss: number
  wavesVignette: number
  tideHorizon: number
  tideLift: number
  tideEclipseSize: number
  tideSwell: number
  tideGlow: number
  tideHueShift: number
  tideSurgeRate: number
  tideGlitter: number
  tideGlade: number
  tideFlare: number
  tideStarDensity: number
  prismSegments: number
  prismZoom: number
  prismDispersion: number
  prismCells: number
  prismEdge: number
  prismGlint: number
  prismCore: number
  prismSpin: number
  prismMorph: number
  prismPlates: number
  prismPlateTint: number
  prismDepth: number
  prismSpark: number
}

// A fresh scene copies these defaults. The panel never mutates them, so
// Reset all restores the tested pose instead of a previously edited bag.
export const marbleHandTuning: Readonly<MarbleHandTuning> = Object.freeze({
  materialMode: 'chrome',
  // The 2026-08-30 user export makes the 215-unit fragment about 148px
  // at the page plane. Keep the selected values exact for Reset all.
  scale: 0.69,
  mobileScale: 0.76,
  // The user's 40px press travel tightens the tip shadow. The floor guard
  // still protects poses outside this saved orientation and motion range.
  heightPx: 92,
  pressHeightPx: 52,
  pressPitch: -0.2565634000431664,
  // The latest export reaches the 0.12rad rock limit after about 11px of
  // pointer travel; the wider spin limit gives lateral motion more room.
  velocityTilt: 0.0111,
  maxTilt: 0.12,
  maxSpin: 0.3490658503988659,
  // 7.5/s settles 98% in about 520ms: weight after the hand stops, without
  // making the cursor look detached from its own input.
  poseDamping: 7.5,
  // Local +X points from wrist to tip. The user's 151.9-degree direction
  // retains the index upper-left and wrist down-right cursor relation.
  baseRotation: 2.651155133779387,
  // The user-selected roll and tilt remain in radians here; the panel
  // displays degrees without rounding these stored values on focus.
  sculptureRoll: 1.9355701404617116,
  sculpturePitch: 0.582939970166106,
  motionEnabled: true,
  keepAbovePage: true,
  // Idle drumming. 1200ms is past the longest pause inside a normal reach
  // across the page, so the fingers do not start twitching mid-gesture.
  // 720ms per finger with the three staggered reads as one impatient roll
  // rather than three separate taps. The two-joint chain turns the tip
  // 1.8x this knuckle angle (marbleHandTapLaw chain constants), so 0.22rad
  // keeps roughly the tip travel the flat 0.35rad hinge had — well past
  // the few pixels a reader notices in peripheral vision — while the curl
  // now bends through the finger. Every tap angle tightens the existing
  // curl, lifting the stone further off the page rather than into it.
  tapEnabled: true,
  tapIdleDelayMs: 1200,
  tapPeriodMs: 720,
  tapLiftRad: 0.22,
  // The pinch closes thumb and index while text is being selected. The
  // angles are capped by the same page-clearance law the tap obeys; the
  // pair stops short of touching so the stone never intersects itself.
  pinchEnabled: true,
  pinchIndexRad: 0.46,
  pinchThumbRad: 0.36,
  // The exported finish uses a broad coat highlight and a stronger room
  // reflection, balanced by the lower key light and exposure below.
  roughness: 0.25,
  clearcoat: 0.81,
  clearcoatRoughness: 0.86,
  envMapIntensity: 3.95,
  stoneColor: '#eee9dc',
  veinColor: '#482f1e',
  veinStrength: 1,
  veinScale: 1.05,
  ior: 2.05,
  specularIntensity: 0.73,
  // The 2026-08-30 user export softens the chrome reflection without adding
  // the stone's broad clearcoat. Keep this finish separate so switching
  // materials never overwrites the saved marble settings.
  chromeRoughness: 0.364,
  chromeReflectionIntensity: 2.95,
  chromeTint: '#eef2f7',
  // The edge uses CSS pixels so camera distance and hand size cannot thin
  // it. A narrow, partly transparent edge keeps the reflected finish clear.
  strokeEnabled: true,
  strokeWidthPx: 2,
  strokeColor: '#171914',
  strokeOpacity: 0.85,
  // A ceiling on bakes, not a guaranteed rate, and it does not cap the
  // hand's motion. Pete chose 30 over 60 from the same pointer sweep
  // recorded at each (m2, 2026-12-16: 30.3 and 60.3 bakes/s at 60 frames/s).
  reflectionFps: 30,
  ambientIntensity: 0.25,
  keyIntensity: 1.2,
  lightX: -170,
  lightY: 270,
  lightZ: 950,
  lightColor: '#fff3db',
  exposure: 0.45,
  // Like Knobs, native colour fields illuminate the object through a dim
  // room bounce and page-plane lights. Pixel-scale inverse-square falloff
  // needs candela in the thousands; neither term changes the native page.
  roomBounce: 0.29,
  pageLightIntensity: 16000,
  shadowsEnabled: true,
  shadowIntensity: 0.8,
  shadowRadius: 10.5,
  // The final DPR 2 browser frame keeps the long index shadow smooth at
  // 2048. A larger map would quadruple this candidate's shadow storage.
  shadowMapSize: 2048,
  // All three backgrounds carry the 2026-08-31 user export — warped,
  // rippled waves; a low-horizon sea with a calm swell and heavy glitter,
  // glade, and flare; and a dense fast-morphing sixteen-mirror prism. The
  // gate's theme fps and diff clauses measure this look, and Reset all
  // restores it.
  wavesZoom: 2.4,
  wavesWarp: 1.65,
  wavesRipple: 0.15,
  wavesContrast: 1.55,
  wavesShift: -0.18,
  wavesSheen: 0.13,
  wavesGloss: 0.14,
  wavesVignette: 0.26,
  tideHorizon: 0.21,
  tideLift: 0.34,
  tideEclipseSize: 0.11,
  tideSwell: 0.8,
  tideGlow: 0.65,
  tideHueShift: -0.17,
  tideSurgeRate: 0.3,
  tideGlitter: 1.95,
  tideGlade: 1.06,
  tideFlare: 1.45,
  tideStarDensity: 0.56,
  prismSegments: 16,
  prismZoom: 3.5,
  prismDispersion: 0.05,
  prismCells: 8,
  prismEdge: 0.25,
  prismGlint: 0.65,
  prismCore: 0.3,
  prismSpin: 0.04,
  prismMorph: 3.75,
  prismPlates: 1.5,
  prismPlateTint: 2,
  prismDepth: 1.2,
  prismSpark: 0.59,
})

export type MarbleHandNumberKey = {
  [Key in keyof MarbleHandTuning]: MarbleHandTuning[Key] extends number ? Key : never
}[keyof MarbleHandTuning]
