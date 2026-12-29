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
}
const zero: Vec = [0, 0, 0, 0]
const initial: CapsuleUniforms = {
  shape: [160, 60, 0, 0],
  optics: [20, 60, 0, 0],
  finish: [0.1, 0.62, 1, 0.85],
  impulse: zero,
  touch: zero,
  light: [-0.47, -0.88, 1, 1],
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
// Combine a narrow scattering lobe with a broader one for rough glass.
// Filtering the whole lobe in linear light washes out dark strokes.
fn scatter(uv:vec2f, sigma:f32, pixel:vec2f, filterWidth:f32)->vec3f {
  let lod=clamp(log2(max(1.,max(sigma*.36,filterWidth*.34))),0.,5.);
  if(sigma<.15){return encode(sampleLight(uv,lod));}
  let step=pixel*sigma*.95;
  var sum=vec3f(0.);
  var squares=vec3f(0.);
  let weights=array<f32,5>(.055,.245,.4,.245,.055);
  for(var i=0;i<5;i++){
    let wx=weights[i];
    for(var j=0;j<5;j++){
      let wy=weights[j];
      let c=sqrt(sampleLight(uv+(vec2f(f32(i),f32(j))-2.)*step,lod));
      sum+=c*(wx*wy);
      squares+=c*c*(wx*wy);
    }
  }
  let scattered=max(vec3f(0.),sum-.54*(squares-sum*sum));
  return encode(scattered*scattered);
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
  let light=normalize(glass.light.xy);
  let facing=dot(light,boundary);
  let back=max(0.,-facing);
  let shadowD=length(cap(p+light*(4.+lift*7.+radius*.062),segment,radius).xy)-radius;
  let softness=radius*(.23+.16*lift);
  let shadow=glass.finish.w*(.245+.125*lift)*exp(-max(shadowD,0.)/softness);
  let outline=(1.-smoothstep(.22,.68,d))*glass.finish.z*.75*(1.-pow(abs(facing),3.));
  let fade=1.-smoothstep(.44,.89,d/(radius*(1.+.46*lift)));
  let outside=vec4f(vec3f(0.),min(1.,shadow*fade+outline));

  // The measured shift of a diagonal wave through the curved edge follows
  // a circular arc. It approaches zero with zero slope at the flat face.
  let shoulder=max(1.,glass.optics.x*(1.+.10*lift));
  let t=clamp(1.-inset/shoulder,0.,1.);
  let sag=1.-sqrt(max(0.,1.-t*t));
  let rough=smoothstep(2.,10.,glass.finish.x);
  let thickness=glass.optics.y*(1.+.11*lift-.07*press);
  let tilt=flow*vec2f(.029,.035)-glass.touch.zw*.005+spot*contact*press*.036/radius;
  let fold=mix(1.,smoothstep(0.,1.12,inset),rough);
  let refracted=thickness*(tilt-boundary*sag*fold);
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
  let fine=mix(min(frost,2./aa),.4/aa,rough);
  var source=scatter(sampleAt,fine,pixel,width);
  var contrast=0.;
  if(rough>0.){
    let soft=scatter(sampleAt,frost*1.12,pixel,width);
    contrast=length(source-soft)*.57735;
    source=mix(source,soft,rough*.74);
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
  let satin=.13+(.94-.04*broad)*value-(.35+.19*broad)*value*value-.085*contrast;
  let transmitted=mix(clear,satin,rough)+chroma*mix(1.06,1.09,rough);
  let facingLight=dot(boundary,normalize(light+tilt+.09*(screenUv-.5)));
  let peak=pow(abs(facingLight),6.);
  let sheen=glass.finish.z;
  let reflection=peak*(.405*bell(inset/.82)+.10*exp(-inset/2.3));
  let caustic=glass.finish.y*pow(back,4.)*bell((inset-1.4)/1.8);
  let contactLight=contact*(.026*glass.shape.w+.095*press);
  let color=transmitted+sheen*(reflection+contactLight)+.22*caustic;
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
    byteSize: 96,
    pack(data, buffer, offset) {
      const target = new Float32Array(buffer.buffer, buffer.byteOffset + offset, 24)
      target.set(data.shape)
      target.set(data.optics, 4)
      target.set(data.finish, 8)
      target.set(data.impulse, 12)
      target.set(data.touch, 16)
      target.set(data.light, 20)
    },
  },
}
