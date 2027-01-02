// Capsule optics — screen-space refraction on the shared canvas backdrop.
// Backdrop mip levels contain linear light (#80). The tint curve operates on display values.
import { unlitSurfaceManifest, type MaterialManifest } from '@petepetrash/munari/gpu'

type Vec = readonly [number, number, number, number]
export interface CapsuleUniforms {
  shape: Vec
  optics: Vec
  finish: Vec
  impulse: Vec
  touch: Vec
  light: Vec
  response: Vec
}
const zero: Vec = [0, 0, 0, 0]
const initial: CapsuleUniforms = {
  shape: [160, 60, 0, 0],
  optics: [20, 60, 0, 0],
  finish: [0.1, 0.62, 1, 0.85],
  impulse: zero,
  touch: zero,
  light: [-0.47, -0.88, 1, 1],
  response: [0, 1, 1.3962634, 1],
}

// Emit straight-line WGSL. Fragment loops also penalize unrelated draws on Safari (platform.md #66).
function grid(size:number,sample:(x:number,y:number)=>string) {
 const taps:string[]=[]
 for(let i=0;i<size;i++)for(let j=0;j<size;j++)taps.push('{'+sample(i,j)+'}')
 return taps.join('\n')
}

const wgsl = /* wgsl */ `
struct Frame { mvp:mat4x4f, modelWorld:mat4x4f, size:vec2f, viewport:vec2f, }
struct Vertex { @builtin(position) position:vec4f, @location(0) point:vec2f, }
struct Capsule {
  shape:vec4f,
  optics:vec4f,
  finish:vec4f,
  impulse:vec4f,
  touch:vec4f,
  light:vec4f,
  response:vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var<uniform> glass: Capsule;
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
// The tangent eases into each cap so a narrow reflected strip does not kink.
fn cap(p:vec2f,span:f32,r:f32)->vec3f {
  let k=min(span,.755*r);
  let x=abs(p.x)-span;
  let t=clamp(.5+x/(2.*max(.001,k)),0.,1.);
  let s=select(k*t*t*t*(2.-t),x,x>k);
  return vec3f(sign(p.x)*s,p.y,t*t*(3.-2.*t));
}
// A coarse mip averages light, which lifts thin, bright details against dark
// colors. Estimate the lost contrast in each channel before mixing the lobes.
fn textureContrast(uv:vec2f,pixel:vec2f,frost:f32)->vec3f{
  let lod=clamp(log2(max(1.,frost*.057)),0.,4.);
  var sum=vec3f(0.);
  var energy=vec3f(0.);
  var xMoment=vec3f(0.);
  var yMoment=vec3f(0.);
  ${grid(4,(i,j)=>`
      let pos=vec2f(f32(${i})-1.5,f32(${j})-1.5);
      let delta=vec2f(pos.x-.36*pos.y,pos.y+.36*pos.x)*pixel*frost*.41;
      let c=sqrt(sampleLight(uv+delta,lod));
      sum+=c*(1./16.);
      energy+=c*c*(1./16.);
      xMoment+=pos.x*c*(1./16.);
      yMoment+=pos.y*c*(1./16.);
    `)}
  // The four positions on each axis have variance 1.25. Subtract the
  // fitted slope so a continuous gradient doesn't behave like fine texture.
  let ramp=.8*(xMoment*xMoment+yMoment*yMoment);
  return max(vec3f(0.),energy-sum*sum-ramp);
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
  let weights=array<f32,5>(.055,.245,.4,.245,.055);
  ${grid(5,(i,j)=>`
      let wx=weights[${i}];
      let wy=weights[${j}];
      let c=sqrt(sampleLight(uv+pixel*(step*(vec2f(f32(${i}),f32(${j}))-2.)),lod));
      sum+=c*(wx*wy);
      squares+=c*c*(wx*wy);
    `)}
  let scattered=max(vec3f(0.),sum-.54*(squares-sum*sum));
  return encode(scattered*scattered);
}

fn sagAt(t:f32)->f32 {
  let u=clamp(t,0.,1.);
  return 1.-sqrt(max(0.,1.-u*u));
}

// Specular light follows the normal around both caps. The broader glow
// fades sooner around the sides than the polished highlight.
fn lobe(dotLight:f32, inset:f32, spread:f32, base:f32)->f32 {
  let along=clamp((dotLight-cos(spread))/(1.-cos(spread)),0.,1.);
  let body=1.-abs(2.*base-1.);
  let diffusion=clamp(glass.response.x,0.,1.);
  let level=mix(.20+.225*body,.43*(1.-base),diffusion);
  let glint=level*pow(along,1.65)*clamp(1.18-inset*1.03,0.,1.);
  return glint+(.066+.215*body)*(1.-base)*pow(along,5.8)*exp(-inset*.57);
}

@fragment fn fsMain(input:Vertex)->@location(0) vec4f {
  let dims=vec2f(textureDimensions(bg));
  let px=frame.viewport/dims;
  let aa=px.x;
  let screenUv=input.position.xy/dims;
  let point=input.point;
  let lift=glass.impulse.z;
  let press=glass.impulse.w;
  let flow=glass.impulse.xy;
  let hw=glass.shape.x;
  let radius=glass.shape.y;
  let stretch=glass.light.zw;
  let turn=glass.shape.z;
  let basis=mat2x2f(cos(turn),sin(turn),-sin(turn),cos(turn));
  let p=(transpose(basis)*point)/stretch;
  let segment=max(hw-radius,0.);
  let curve=cap(p,segment,radius);
  let q=curve.xy;
  let lengthQ=max(.0001,length(q));
  let boundary=q*vec2f(curve.z,1.)/lengthQ;
  let spot=p-glass.touch.xy;
  let contact=exp(-dot(spot,spot)/(radius*radius*1.28));
  let dent=contact*press*.037;
  let d=lengthQ-radius*(1.+dent);
  let inset=max(-d,0.);
  let cov=1.-smoothstep(-.56*aa,.56*aa,d);
  let rough=clamp(glass.response.x,0.,1.);
  let shade=glass.finish.w;
  let light=normalize(transpose(basis)*glass.light.xy);
  let facing=dot(light,boundary);
  let large=max(0.,radius-32.);
  let shadowDistance=length(cap(p+light*(8.+lift*7.),segment,radius).xy)-radius;
  let spread=4.+min(large,44.)*.417+lift*6.;
  let shadow=(.012+.003*min(large,44.))*smoothstep(-2.*spread,2.*spread,-shadowDistance);
  let ring=.006*bell((shadowDistance+2.)/6.);
  let fade=1.-smoothstep(.44,.89,d/(radius*(1.+.46*lift)));
  let side=1.-pow(abs(facing),3.);
  let outline=(1.-smoothstep(.17,.8,d))*side;
  let baseLight=encode(sampleLight(screenUv,0.));
  let brightness=dot(baseLight,vec3f(.2126,.7152,.0722));
  let border=glass.finish.z*mix(.94-.67*brightness,1.48,rough);
  let outside=vec4f(vec3f(0.),clamp(shade*(shadow+ring)*fade+border*outline,0.,1.));

  // The measured shift of a diagonal wave through the curved edge follows
  // a circular arc. It approaches zero with zero slope at the flat face.
  let shoulder=max(1.,glass.optics.x*(1.+.10*lift));
  let t=clamp(1.-inset/shoulder,0.,1.);
  let thickness=glass.optics.y*(1.+.11*lift-.07*press);
  let tilt=flow*vec2f(.029,.035)-glass.touch.zw*.005+spot*contact*press*.036/radius;
  let inner=thickness*sagAt(t);
  let outer=max(16.,.5*radius)*sagAt(1.-max(0.,d)/max(16.,.4*radius))*glass.response.w;
  let travel=mix(inner,.65*mix(-outer,inner,smoothstep(-.38,1.1,inset)),rough);
  let refracted=thickness*tilt-boundary*travel;
  let zoom=glass.optics.z*(1.+.15*press);
  let bend=refracted-p*(zoom/(1.+zoom));
  let sampleAt=screenUv+basis*(bend*stretch)/frame.viewport;
  let gx=dpdx(sampleAt)*dims;
  let gy=dpdy(sampleAt)*dims;
  // Include the pixel footprint to keep the moving rim from undersampling strokes.
  let width=max(length(gx),length(gy));

  if(cov<=0.){return outside;}
  let pixel=1./dims;
  let frost=glass.finish.x/aa;
  let bleed=clamp((radius-32.)/60.,0.,1.);
  let fine=mix(frost,frost*(.035+.83*bleed),rough);
  var source=scatter(sampleAt,fine,pixel,width);
  var contrast=0.;
  if(rough>0.){
    let soft=scatter(screenUv,frost*1.26,pixel,1.);
    let energy=textureContrast(screenUv,pixel,frost);
    contrast=length(source-soft)*.57735;
    let granular=smoothstep(.004,.065,dot(energy,vec3f(.2126,.7152,.0722)));
    let darken=min(vec3f(.16),energy*.92);
    source=mix(source,soft-darken,rough*(.72+.23*bleed+.04*granular));
  }
  if(glass.optics.w>0.){
    let shift=basis*refracted*glass.optics.w/frame.viewport;
    let level=clamp(log2(max(1.,max(frost,width*.48))),0.,5.);
    let plus=sampleLight(sampleAt+shift,level);
    let minus=sampleLight(sampleAt-shift,level);
    let base=sampleLight(sampleAt,level);
    source+=encode(vec3f(plus.r,base.g,minus.b))-encode(base);
  }
  let luma=dot(source,vec3f(.2126,.7152,.0722));
  let chroma=source-luma;
  let clear=.125+.955*luma;
  let broad=smoothstep(28.,60.,radius);
  let value=min(luma,1.-.15*broad);
  let satin=.13+(.972-.05*broad)*value-(.385+.185*broad)*value*value-.08*contrast-.16*contrast*contrast;
  let gain=1.127-.057*smoothstep(.18,.36,length(chroma))-.345*smoothstep(.57,.94,luma)*smoothstep(.13,.37,length(chroma));
  let transmitted=mix(clear,satin,rough)+chroma*mix(1.06,gain,rough);
  let facingLight=dot(boundary,normalize(light+tilt));
  let sheen=glass.finish.z;
  let angle=glass.response.z;
  let base=clamp(dot(transmitted,vec3f(.2126,.7152,.0722)),0.,1.);
  let key=lobe(facingLight,inset,angle,base);
  let fill=lobe(-facingLight,inset,angle,base)*glass.response.y;
  let caustic=glass.finish.y*pow(max(0.,-facing),4.)*bell((inset-1.4)/1.8)*(.04+.24*lift);
  let contactLight=contact*(.026*glass.shape.w+.095*press);
  let rim=mix(1.+.13*smoothstep(.30,.62,base)-.49*smoothstep(.63,.93,base),1.,rough);
  let color=transmitted+sheen*(rim*(key+fill)+contactLight)+caustic;
  return mix(outside,vec4f(color,1.),cov);
}
`

export const capsuleMaterial: MaterialManifest<CapsuleUniforms> = {
  ...unlitSurfaceManifest,
  name: 'glass-lab-capsule',
  needsBackdrop: true,
  depthTest: false,
  readsKeyLight: false,
  readsKeyLightPosition: false,
  wgsl,
  customUniforms: {
    initial,
    byteSize: 112,
    pack(data, buffer, offset) {
      const target = new Float32Array(buffer.buffer, buffer.byteOffset + offset, 28)
      target.set(data.shape)
      target.set(data.optics, 4)
      target.set(data.finish, 8)
      target.set(data.impulse, 12)
      target.set(data.touch, 16)
      target.set(data.light, 20)
      target.set(data.response, 24)
    },
  },
}
