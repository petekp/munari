// Quick settings glass — the wallpaper owns the final pass. Its backdrop is
// the transparent first pass of live Surface.Views. Only the thin moving
// lip samples the controls away from their normal position.

import { unlitSurfaceManifest, type MaterialManifest } from '@petepetrash/munari/gpu'

export type Four = readonly [number, number, number, number]

export interface GlassUniforms {
  readonly box: Four
  readonly motion: Four
  readonly hand: Four
  readonly image: Four
  readonly panel: Four
  readonly edge: Four
  readonly pin: Four
  readonly lens: Four
  readonly detail: Four
  readonly crop: Four
  readonly fine: Four
}

const initial: GlassUniforms = {
  box: [0, 0, 1, 1],
  motion: [0, 0, 0, 0],
  hand: [0, 0, 0, 0],
  image: [1, 0, 0, 0],
  panel: [0, 0, 0, 0],
  edge: [0, 0, 0, 0],
  pin: [0, 0, 0, 0],
  lens: [0, 0, 0, 0],
  detail: [0, 0, 0, 0],
  crop: [1, 1, 0, 0],
  fine: [0, 0, 0, 0],
}

const wgsl = /* wgsl */ `
struct Frame {
  mvp: mat4x4f,
  modelWorld: mat4x4f,
  size: vec2f,
  viewport: vec2f,
}
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}
struct Glass {
  box: vec4f,
  motion: vec4f,
  hand: vec4f,
  image: vec4f,
  panel: vec4f,
  edge: vec4f,
  pin: vec4f,
  lens: vec4f,
  detail: vec4f,
  crop: vec4f,
  fine: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var wallpaperSampler: sampler;
@group(0) @binding(2) var wallpaper: texture_2d<f32>;
@group(1) @binding(0) var<uniform> glass: Glass;
@group(2) @binding(0) var viewSampler: sampler;
@group(2) @binding(1) var views: texture_2d<f32>;

@vertex fn vsMain(@location(0) position: vec3f, @location(1) uv: vec2f) -> Vertex {
  return Vertex(frame.mvp * vec4f(position, 1.0), vec2f(uv.x, 1. - uv.y));
}

fn grain(pixel: vec2f) -> f32 {
  let p = fract(pixel.xyx * vec3f(.1031, .1030, .0973));
  let q = p + dot(p, p.yzx + 33.33);
  return fract((q.x + q.y) * q.z) - .5;
}

fn gaussian(x: f32, radius: f32) -> f32 {
  let d = x / radius;
  return exp(-d * d);
}

fn background(point: vec2f, lod: f32) -> vec3f {
  let c = textureSampleLevel(wallpaper, wallpaperSampler, (point / frame.size) * glass.crop.xy + glass.crop.zw, lod).rgb;
  let grade = mix(vec3f(.94, .988, 1.), vec3f(1.14, .88, .65), glass.image.y);
  return clamp(((c-.45)*glass.image.w+.45) * grade * glass.image.x, vec3f(0.), vec3f(1.));
}

// The canvas backdrop is premultiplied linear light. Recover straight color
// before encoding it into the wallpaper's space.
fn ink(point: vec2f, lod: f32) -> vec4f {
  let pm = textureSampleLevel(views, viewSampler, point / frame.size, lod);
  let c = pm.rgb / max(.0001, pm.a);
  let rgb = select(1.055 * pow(max(c, vec3f(0.)), vec3f(1./2.4)) - .055, 12.92 * c, c <= vec3f(.0031308));
  return vec4f(rgb * pm.a, pm.a);
}

fn front(x: f32) -> f32 {
  let u = (x - glass.box.x) / glass.box.z;
  let along = u - glass.motion.z;
  let sweep = 1. - exp(-4.2 * along * along);
  return glass.box.y + glass.box.w + glass.motion.x * sweep;
}

fn roundedBox(p: vec2f, halfBox: vec2f, radius: f32) -> f32 {
  let q = abs(p) - halfBox + radius;
  return length(max(q, vec2f(0.))) + min(max(q.x, q.y), 0.) - radius;
}

fn sheetDistance(p: vec2f) -> f32 {
  let halfBox = vec2f(glass.box.z, front(p.x) - glass.box.y) * .5;
  let center = glass.box.xy + halfBox;
  return roundedBox(p - center, halfBox, min(glass.motion.w, halfBox.y));
}

fn pinDistance(p: vec2f) -> f32 {
  return roundedBox(p - glass.pin.xy, glass.pin.zw * .5, glass.pin.w * .5);
}

fn distanceToPanel(p: vec2f) -> f32 {
  let sheet = sheetDistance(p);
  if (glass.pin.w < .7) { return sheet; }
  let pin = pinDistance(p);
  // Restrict the smooth union to the contact point so the rest of the
  // panel stays still when the user pulls a long slider away.
  let neck = 4. + 32. * gaussian(p.x - glass.pin.x, 56.);
  let weight = max(neck - abs(sheet - pin), 0.) / neck;
  return min(sheet, pin) - neck * .25 * weight * weight;
}

fn cropPreview(uv: vec2f, offset: vec2f, extent: vec2f) -> vec3f {
  let photo = textureSampleLevel(wallpaper, wallpaperSampler, uv, 1.2).rgb;
  let center = glass.crop.zw + glass.crop.xy * .5;
  let distance = roundedBox(offset - (center - .5) * 2. * extent, glass.crop.xy * extent, 5.);
  let inset = roundedBox(offset, extent - vec2f(5.), 19.);
  let border = max(distance, inset);
  let image = mix(photo * (.9 * glass.image.x + .1), photo * .37, smoothstep(-.5, .5, distance));
  return mix(image, vec3f(.995), 1. - smoothstep(.23, 1.18, abs(border)));
}

fn exposurePreview(uv: vec2f, offset: vec2f, extent: vec2f) -> vec3f {
  let point = vec2f(glass.lens.x, frame.size.y * .44) + (uv - .5) * extent * 1.6;
  let ratio = (.39 + .0076 * glass.detail.z) / (.39 + .0076 * glass.detail.w);
  var c = background(point, .45) * select(1., ratio, offset.x < 0.);
  c *= .58 + .37 * gaussian(offset.y + 2., 19.);
  c = mix(c, vec3f(.018, .038, .059), .76 * smoothstep(1., 30., offset.y));

  let spacing = 3.75 + 8.5 * glass.fine.x;
  let local = offset.x / spacing + glass.detail.w;
  let nearest = round(local);
  let major = abs(nearest - round(nearest / 5.) * 5.) < .01;
  let alpha = select(.57, .93, major) * (1. - smoothstep(.28, .49, abs(uv.x - .5)));
  let tick = 1. - smoothstep(.25, .93, abs(local - nearest) * spacing);
  let end = select(26., 18., major);
  let bar = smoothstep(end - 1., end + .5, offset.y) * (1. - smoothstep(34., 35., offset.y));
  if (nearest >= 0. && nearest <= 100.) { c += vec3f(alpha * bar * tick); }
  c += vec3f(.53 * gaussian(offset.x, .76));
  let center = (1. - smoothstep(.35, 1.3, abs(offset.x))) * smoothstep(8., 14., offset.y);
  return mix(c, vec3f(1., .85, .5), center);
}

fn preview(p: vec2f, scene: vec3f) -> vec3f {
  let phase = glass.detail.y;
  if (phase < .001) { return scene; }
  let extent = glass.lens.zw * .5;
  let offset = (p - glass.lens.xy) / (.82 + .18 * phase);
  let d = roundedBox(offset, extent, 23.);
  if (d > 60.) { return scene; }
  let shadow = roundedBox(offset - vec2f(0., 8.), extent, 24.);
  let under = scene * (1. - .52 * exp(-max(0., shadow) / 12.) * phase);
  if (d > 1.) { return under; }
  let lip = clamp(1. + d / 8., 0., 1.);
  let uv = offset / (2. * extent) * (1. - .17 * lip * lip) + .5;
  var c: vec3f;
  if (glass.detail.x > 1.5) {
    c = cropPreview(uv, offset, extent);
  } else {
    c = exposurePreview(uv, offset, extent);
  }
  c += vec3f(.23, .26, .30) * lip * lip + .5 * gaussian(d + 1., .75) - .08 * gaussian(d + 2.3, .9);
  return mix(under, c, phase * (1. - smoothstep(-.65, .65, d)));
}

fn edgeNormal(p: vec2f) -> vec2f {
  let step = vec2f(.35, 0.);
  let x = distanceToPanel(p + step) - distanceToPanel(p - step);
  let y = distanceToPanel(p + step.yx) - distanceToPanel(p - step.yx);
  // The distance gradient vanishes along the middle of a flat face.
  let slope = vec2f(x, y);
  return slope * inverseSqrt(max(dot(slope, slope), 1e-6));
}

fn transmitted(p: vec2f, edge: vec2f, t: f32, blur: f32) -> vec3f {
  let strength = .995 * t * t;
  let normal = vec3f(edge * strength, sqrt(1. - strength * strength));
  let ray = refract(vec3f(0., 0., -1.), normal, 1./1.49);
  let offset = ray.xy * (34. + 12. * glass.motion.y) / max(.1, -ray.z);
  let a = background(p + offset * 1.037, blur);
  let b = background(p + offset, blur);
  let c = background(p + offset * .963, blur);
  return vec3f(a.r, b.g, c.b);
}

fn reflections(p: vec2f, edge: vec2f, d: f32, roll: f32) -> vec3f {
  let fromHand = glass.hand.xy - p;
  let glint = gaussian(length(fromHand), 122.) * glass.hand.z;
  let key = dot(edge, normalize(vec2f(-.58, -.84)));
  let crossLight = pow(abs(dot(edge, normalize(vec2f(1., -.34)))), 8.);
  let incidence = pow(abs(key), 7.);
  let gloss = .17 + .4 * incidence + .37 * crossLight + .33 * glint;
  let bevel = gaussian(d+.68, .67) * (.14 + gloss * .64);
  let cut = gaussian(d+2.05, .92);
  let band = gaussian(d+3.75, 1.32);
  let rim = vec3f(.91, .97, 1.) * (bevel + band * gloss * .23) - vec3f(cut * .096);
  let reflected = background(p + edge * 88., 1.4);
  let streak = pow(abs(dot(edge, normalize(fromHand + vec2f(.001)))), 8.) * glint;
  let extra = (.044 + .22 * streak + .084 * key + glass.hand.w * .092) * roll * roll;
  return rim + (reflected + .3) * extra;
}

// The shoulder of the glass rolls the departing row into its inner face.
// A control kept under the query stays on the flat face throughout the fold.
fn movingContent(p: vec2f, lip: f32, top: f32) -> vec4f {
  let sweep = glass.motion.y;
  let clearance = glass.edge.x;
  let inside = lip - clearance;
  let rowRadius = glass.edge.y * .5;
  let held = (1. - smoothstep(rowRadius - 4., rowRadius + 4., abs(p.y - glass.panel.y))) * glass.edge.w;
  let amount = (1. - held) * sweep;
  let turn = (1. - smoothstep(.0, 39., inside)) * amount;
  let sampleAt = p + vec2f(0., 21. * turn * turn);
  let cap = smoothstep(0., 13., top);
  let fade = smoothstep(-1., 9., inside);
  let cover = mix(cap * fade, 1., held);
  return ink(sampleAt, .94 * turn) * cover;
}

@fragment fn fsMain(input: Vertex) -> @location(0) vec4f {
  let p = input.uv * frame.size;
  let d = distanceToPanel(p);
  let light = glass.panel.z;
  let blur = glass.image.z;
  let paper = background(p, blur);
  let lift = glass.motion.y;
  let displacedEdge = distanceToPanel(p - vec2f(1., 17. + lift * 7.));
  let shadow = .23 * exp(-max(displacedEdge, 0.) / 32.) + .19 * exp(-max(d, 0.) / 7.);
  let wall = paper * (1. - shadow) + gaussian(d-3., 4.2) * (.047 + .068 * lift) * paper;
  if (d >= 1.) { return vec4f(preview(p, wall), 1.); }

  let edge = edgeNormal(p);
  let roll = clamp(1. + d / (22. + lift * 13.), 0., 1.);
  let veil = background(p, 5.25);
  let prism = transmitted(p, edge, roll, mix(4.2, .22, roll));
  let pigment = mix(vec3f(.057, .064, .083), vec3f(.945, .957, .97), light);
  let center = glass.box.xy + glass.box.zw * .5;
  let fromCenter = (p-center)/glass.box.zw;
  let hand = gaussian(length(p-glass.hand.xy), 150.) * glass.hand.z;
  let lightFall = clamp(.44 - dot(fromCenter, vec2f(.42,.69)), 0., 1.);
  let thickness = smoothstep(71., 250., glass.box.w);
  let pinEdge = pinDistance(p);
  let isPin = pinEdge < 0.;
  let cover = select(.48 + .24 * thickness, .60, isPin) + .26 * glass.panel.w;
  var c = mix(veil, pigment, cover);
  c += (.04 * lightFall + .024 * hand) * (1.-light);
  c = mix(c, prism, (.04 + .76 * pow(roll, 1.76)) * (1.-glass.panel.w));
  c += reflections(p, edge, d, roll);
  if (isPin) {
    let overlap = 1. - smoothstep(-5., 8., sheetDistance(p));
    let pixel = ink(p, 0.) * (1. - overlap);
    let highlight = background(p - edge * roll * 18., 1.75);
    c = mix(c, highlight, .08 * (1. - glass.panel.w));
    c += vec3f(.4 * gaussian(pinEdge + 1., .9) * overlap);
    let result = mix(pixel.rgb + (1. - pixel.a) * c, wall, smoothstep(-.56, .56, d));
    return vec4f(preview(p, result), 1.);
  }
  let edgeY = front(p.x) - p.y;
  let top = p.y - glass.box.y - glass.panel.x;
  let content = movingContent(p, edgeY, top);
  let lightY = front(p.x) - glass.edge.x;
  let reflection = ink(vec2f(p.x, lightY - 7. + 12. * sin(edgeY * .15)), 3.9);
  let sheen = gaussian(edgeY - 5., 4.) + .42 * gaussian(edgeY - 9., 9.);
  c += (reflection.rgb * 1.28 + vec3f(.06, .084, .12)) * sheen * lift;
  let selection = gaussian(p.y - glass.panel.y, 27.);
  let innerArea = smoothstep(1., 26., min(edgeY, top));
  c += (.048-.087*light) * selection * innerArea;
  c += grain(input.position.xy) * .011;
  let divider = gaussian(top, .63) * smoothstep(20., 64., edgeY) * (1. - smoothstep(.36, .47, abs(fromCenter.x)));
  c += vec3f(.11-.22*light) * divider;
  let color = content.rgb + (1. - content.a) * c;
  return vec4f(preview(p, mix(color, wall, smoothstep(-.56, .56, d))), 1.);
}
`

const BYTES_PER_VECTOR = 4 * Float32Array.BYTES_PER_ELEMENT

export const searchGlass: MaterialManifest<GlassUniforms> = {
  ...unlitSurfaceManifest,
  name: 'quick-settings-glass',
  needsBackdrop: true,
  depthTest: false,
  readsKeyLight: false,
  readsKeyLightPosition: false,
  wgsl,
  customUniforms: {
    byteSize: 11 * BYTES_PER_VECTOR,
    initial,
    pack({ box, motion, hand, image, panel, edge, pin, lens, detail, crop, fine }, data, offset) {
      const floats = new Float32Array(data.buffer, data.byteOffset + offset, 44)
      floats.set(box)
      floats.set(motion, 4)
      floats.set(hand, 8)
      floats.set(image, 12)
      floats.set(panel, 16)
      floats.set(edge, 20)
      floats.set(pin, 24)
      floats.set(lens, 28)
      floats.set(detail, 32)
      floats.set(crop, 36)
      floats.set(fine, 40)
    },
  },
}
