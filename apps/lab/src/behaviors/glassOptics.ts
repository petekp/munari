// Glass optics — the WGSL of a glass draw: its frame, the backdrop it reads,
// the distance to a rounded box, the scattering and the rim's light.
//
// The law: a shader that draws glass has no loop. In Safari a fragment shader
// costs about four times as much from its first loop on (platform.md #66), so
// the build of the string writes each repeated line out.
//
// Ownership: a scene's material adds its own shapes and colors. liquidCalendarField.ts
// draws many pieces in one draw.
const steps = (count: number, line: (i: number) => string) => Array.from({ length: count }, (_, i) => line(i)).join('\n')
const grid = (count: number, line: (i: number, j: number) => string) => steps(count, (i) => steps(count, (j) => line(i, j)))
const weights = ['.055', '.245', '.4', '.245', '.055']

export const glassOptics = /* wgsl */ `
struct Frame { mvp:mat4x4f, modelWorld:mat4x4f, size:vec2f, viewport:vec2f, }
struct Vertex { @builtin(position) position:vec4f, @location(0) point:vec2f, }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(2) @binding(0) var bgSampler:sampler;
@group(2) @binding(1) var bg:texture_2d<f32>;

@vertex fn vsMain(@location(0) position:vec3f) -> Vertex {
  let offset=frame.modelWorld * vec4f(position,0.);
  return Vertex(frame.mvp * vec4f(position,1.),vec2f(offset.x,-offset.y));
}

fn sampleLight(uv:vec2f,lod:f32)->vec3f {
  return textureSampleLevel(bg,bgSampler,uv,lod).rgb;
}
fn encode(c:vec3f)->vec3f {
  let x=max(c,vec3f(0.));
  return select(x*12.92,1.055*pow(x,vec3f(1./2.4))-.055,x>vec3f(.0031308));
}
fn bell(x:f32)->f32 {return exp(-x*x);}
// How far a point stands past the straight part of each side, with the slope of
// that length. The tangent eases into each corner so a narrow reflected strip
// does not kink.
fn corner(p:vec2f,half:vec2f,r:f32)->vec4f {
  let span=max(half-r,vec2f(0.));
  let k=min(span,vec2f(.755*r));
  let x=abs(p)-span;
  let t=clamp(.5+x/(2.*max(vec2f(.001),k)),vec2f(0.),vec2f(1.));
  let s=select(k*t*t*t*(2.-t),x,x>k);
  return vec4f(sign(p)*s,t*t*(3.-2.*t));
}
// Combine a narrow scattering lobe with a broader one for rough glass.
// Filtering the whole lobe in linear light washes out dark strokes.
fn scatter(uv:vec2f, sigma:f32, pixel:vec2f, filterWidth:f32)->vec3f {
  let lod=clamp(log2(max(1.,max(sigma*.36,filterWidth*.34))),0.,5.);
  if(sigma<.15){return encode(sampleLight(uv,lod));}
  // A rotated lattice covers more distinct offsets across horizontal and vertical strokes.
  let axis=vec2f(.89442719,.44721360);
  let step=mat2x2f(axis,vec2f(-axis.y,axis.x))*(sigma*.95);
  var sum=vec3f(0.);
  var squares=vec3f(0.);
${grid(5, (i, j) => `  {
    let c=sqrt(sampleLight(uv+pixel*(step*vec2f(${i - 2},${j - 2})),lod));
    sum+=c*(${weights[i]}*${weights[j]});
    squares+=c*c*(${weights[i]}*${weights[j]});
  }`)}
  let scattered=max(vec3f(0.),sum-.54*(squares-sum*sum));
  return encode(scattered*scattered);
}

fn sagAt(t:f32)->f32 {
  let u=clamp(t,0.,1.);
  return 1.-sqrt(max(0.,1.-u*u));
}

// Specular light follows the normal around both caps. The broader glow
// fades sooner around the sides than the polished highlight.
fn lobe(dotLight:f32, inset:f32, spread:f32, base:f32, diffusion:f32)->f32 {
  let along=clamp((dotLight-cos(spread))/(1.-cos(spread)),0.,1.);
  let body=1.-abs(2.*base-1.);
  let level=mix(.20+.225*body,.43*(1.-base),diffusion);
  let glint=level*pow(along,1.65)*clamp(1.18-inset*1.03,0.,1.);
  return glint+(.066+.215*body)*(1.-base)*pow(along,5.8)*exp(-inset*.57);
}

fn piece(offset:vec2f, shape:vec4f, stretch:vec3f)->vec3f {
  let undo=mat2x2f(stretch.z,-stretch.y,-stretch.y,stretch.x);
  let curve=corner(undo*offset,shape.xy,shape.z);
  let size=max(.0001,length(curve.xy));
  let edge=curve.xy*curve.zw/size;
  let out=undo*edge;
  // The slope of the stretched distance says how many px one unit of it spans here.
  let scale=(length(edge)+.0001)/(length(out)+.0001);
  return vec3f((size-shape.z)*scale,out*scale);
}
`
