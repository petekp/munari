// Control optics — one coverage transfer for arbitrary foreground masks.
import { unlitSurfaceManifest, type MaterialManifest } from '@petepetrash/munari/gpu'
import { capsuleMaterial } from './glassLabMaterial'
import type { Kind, Pose } from './glassControlMotion'
export const width = 356,
  height = 112
export function panel(p: Pose, k: Kind) {
  return [p.track, k === 'switch' ? 1 : k === 'slider' ? 2 : 0, p.alpha, 0]
}
export const backing: MaterialManifest<number[]> = {
  ...unlitSurfaceManifest,
  name: 'track',
  depthTest: false,
  fragmentEntry: 'track',
  customUniforms: {
    byteSize: 16,
    initial: [0, 0, 0, 0],
    pack(v, view, i) {
      new Float32Array(view.buffer, view.byteOffset + i, 4).set(v)
    },
  },
  wgsl:
    unlitSurfaceManifest.wgsl +
    `
@group(1) @binding(0) var<uniform> fill:vec4f;
@fragment fn track(@location(0) uv:vec2f)->@location(0) vec4f {
  let src=samplePlane(tex,samp,uv,frame._r1.zw,frame.paintOrigin.xy);
  let p=(uv-0.5)*frame.size;
  let aa=fwidth(p.x);
  if(fill.y==2.0){
    let extent=fill.x;
    let dx=p.x-clamp(p.x,-145.,extent-3.);
    let mask=1.-smoothstep(-aa*.55,aa*.55,length(vec2f(dx,p.y))-3.);
    return vec4f(mix(src.rgb,vec3f(0.,145.,255.)/255.,mask),1.);
  }
  if(fill.y==1.0){
    let amount=1.-smoothstep(-aa*.55,aa*.55,length(vec2f(max(0.,abs(p.x)-17.5),p.y))-14.);
    let ink=mix(vec3f(90.,90.,94.),vec3f(48.,209.,88.),fill.x);
    return vec4f(mix(vec3f(28.,28.,30.),ink,amount)/255.,1.);
  }
  return src;
}
`,
}

export function optics(p: Pose, k: Kind, previous: number) {
  const content = k === 'segments'
  const r = p.height / 2
  const face = content ? 0 : 0.1
  const warp = k === 'slider' ? 0 : 9
  const edge = content ? 0.2 : 0.36
  const amount = content ? 0.3 : 0.6
  return [
    p.width / 2,
    r,
    p.x,
    p.y,
    p.alpha,
    warp,
    r * edge,
    r * amount,
    face,
    content ? 1 : 0,
    content ? 0.1 : 0.4,
    p.returning,
    p.energy,
    p.impulse,
    previous,
    0,
    0,
    0,
    0,
    0,
    0,
    -1,
    1,
    1,
    0,
    0,
    1.3962634,
    0,
  ]
}

export const liquidLens: MaterialManifest<number[]> = {
  ...capsuleMaterial,
  name: 'liquid-lens',
  fragmentEntry: 'lens',
  customUniforms: {
    byteSize: 112,
    initial: Array(28).fill(0),
    pack(v, view, i) {
      new Float32Array(view.buffer, view.byteOffset + i, 28).set(v)
    },
  },
  wgsl:
    capsuleMaterial.wgsl +
    `
@group(0) @binding(1) var inkSampler:sampler;
@group(0) @binding(2) var inkTex:texture_2d<f32>;
// Overlapping foreground copies composite source-over during the lens transfer.
// The model reaches full cutout at one quarter reveal (README.md).
fn transferCoverage(coverage: vec3f, reveal: f32) -> vec3f {
  let start = 4. * glass.impulse.z;
  let end = 4. * reveal;
  let a = min(1.,start);
  let b = min(1.,end);
  let span = abs(end - start);
  let fraction = select(1.,abs(a-b)/max(span,1e-7),span>0.);
  let average = (a+b)*.5 - (a*a+a*b+b*b)/3.;
  let overlap = select(average*fraction,0.,end==0. || (start==0. && end>=1.));
  return coverage - coverage*coverage*overlap;
}
fn glyph(uv:vec2f,lod:f32,weight:f32)->f32{
  let pos=uv+vec2f(.13,.333333)/frame.size;
  let ink=textureSampleLevel(inkTex,inkSampler,pos,lod).r;
  if(weight<.001){return ink;}
  let step=vec2f(.105,0.)/frame.size;
  let left=textureSampleLevel(inkTex,inkSampler,pos-step,lod).r;
  let right=textureSampleLevel(inkTex,inkSampler,pos+step,lod).r;
  return mix(ink,max(ink,max(left,right)),weight);
}
fn mapThroughLens(pos:vec2f,extent:vec2f,pressure:f32)->vec2f{
  let normalized=pos/extent;
  let grazing=normalized/max(vec2f(.02),sqrt(abs(normalized)));
  let delta=(vec2f(.35,.18)*normalized+vec2f(.065,.47)*grazing)*pressure;
  let q=pos+delta;
  let capCenter=clamp(q.x,extent.y-extent.x,extent.x-extent.y);
  let local=q-vec2f(capCenter,0.);
  let ratio=min(1.,extent.y/max(.001,length(local)));
  return vec2f(capCenter,0.)+local*ratio;
}

fn lensTap(spot:vec2f,offset:vec2f,extent:vec2f,pressure:f32,lod:f32)->vec3f{
  let ray=mapThroughLens(spot+offset,extent,pressure);
  let loc=.5+(ray+glass.shape.zw)/frame.size;
  return sqrt(sampleLight(loc,lod));
}

fn soften(spot:vec2f,extent:vec2f,pressure:f32,sigma:f32,aa:f32,footprint:f32)->vec3f{
  let axis=vec2f(.89442719,.44721360);
  let u=axis*sigma;
  let v=vec2f(-u.y,u.x);
  let scale=vec2f(1.)+pressure*vec2f(.25,.35)/extent;
  let level=max(.001,sigma/aa)*max(scale.x,scale.y);
  let lod=max(0.,log2(max(1.,max(level*.65,footprint*.42))));
  let a=lensTap(spot,u*.48+v*.48,extent,pressure,lod);
  let b=lensTap(spot,-u*.48+v*.48,extent,pressure,lod);
  let c=lensTap(spot,u*.48-v*.48,extent,pressure,lod);
  let d=lensTap(spot,-u*.48-v*.48,extent,pressure,lod);
  let e=lensTap(spot,u*1.38+v*.62,extent,pressure,lod);
  let f=lensTap(spot,-u*1.38+v*.62,extent,pressure,lod);
  let g=lensTap(spot,u*1.38-v*.62,extent,pressure,lod);
  let h=lensTap(spot,-u*1.38-v*.62,extent,pressure,lod);
  let i=lensTap(spot,v*1.38+u*.62,extent,pressure,lod);
  let j=lensTap(spot,-v*1.38+u*.62,extent,pressure,lod);
  let k=lensTap(spot,v*1.38-u*.62,extent,pressure,lod);
  let l=lensTap(spot,-v*1.38-u*.62,extent,pressure,lod);
  let m=lensTap(spot,(u+v)*1.73,extent,pressure,lod);
  let o=lensTap(spot,(u-v)*1.73,extent,pressure,lod);
  let p=lensTap(spot,(v-u)*1.73,extent,pressure,lod);
  let q=lensTap(spot,(-u-v)*1.73,extent,pressure,lod);
  let mean=(a+b+c+d)*.105+(e+f+g+h+i+j+k+l)*.0625+(m+o+p+q)*.02;
  let energy=(a*a+b*b+c*c+d*d)*.105+(e*e+f*f+g*g+h*h+i*i+j*j+k*k+l*l)*.0625+(m*m+o*o+p*p+q*q)*.02;
  let col=max(vec3f(0.),mean-.54*(energy-mean*mean));
  return encode(col*col);
}

@fragment fn lens(input:Vertex)->@location(0) vec4f {
  let dims=vec2f(textureDimensions(bg));
  let uv=input.position.xy/dims;
  let px=frame.size/dims;
  let aa=px.x;
  let p=(uv-.5)*frame.size-glass.shape.zw;
  let radius=glass.shape.y;
  let half=glass.shape.x;
  let span=max(0.,half-radius);
  let q=cap(p,span,radius);
  let presence=glass.optics.x;
  let spring=max(0.,glass.impulse.x);
  let transition=presence*(1.-presence);
  let returning=glass.finish.w;
  let d=length(q.xy)-radius+select(mix(.22,1.72,returning)*transition,0.,glass.finish.y>.5);
  let n=q.xy*vec2f(q.z,1.)/max(length(q.xy),.001);
  let inset=max(-d,0.);
  let lift=glass.optics.x;
  let hasType=glass.finish.y>.5;
  let plain=encode(sampleLight(uv,0.));
  let text=select(0.,glyph(uv,0.,0.),hasType);
  let edge=1.-smoothstep(-aa*.6,aa*.6,d);
  let amplitude=select(spring,lift,hasType);
  let shadowD=length(cap(p-vec2f(0.,mix(2.,7.,lift)),span,radius).xy)-radius;
  let shadow=mix(.047,.105,lift)*smoothstep(-12.,7.,-shadowD);
  let stroke=4.*amplitude;
  let sigma=1.+2.*amplitude;
  let width=sqrt(sigma*sigma+stroke*stroke/12.);
  let ringD=length(cap(p-vec2f(0.,8.*amplitude),span,radius).xy)-radius+stroke*.5;
  let shade=stroke*amplitude/(2.50663*width)*bell(.70710678*ringD/width);
  let ring=glass.finish.z*shade;
  let baseShadow=glass.finish.z*bell((shadowD-1.)/4.)*.18*lift;
  let penumbra=shadow*mix(1.,.18,lift)+ring;
  let darkness=select(penumbra,.26*(shadow+baseShadow),hasType);
  let outline=lift*(.5+.33*(1.-abs(n.y)))*(1.-smoothstep(.15,.91,d));
  let outside=mix(plain*(1.-darkness)*(1.-outline),vec3f(1.),text);
  let heldWarp=glass.optics.y*sagAt(1.-inset/(radius*select(1.72,1.55,hasType)));
  let refraction=select(amplitude,1.,hasType);
  let bend=refraction*glass.optics.w*sagAt(1.-inset/max(.1,glass.optics.z*refraction));
  let point=p+n*(heldWarp*refraction-bend);
  let pressure=select(50.*glass.impulse.y,0.,hasType);
  let extent=vec2f(half,radius);
  let offset=mapThroughLens(point,extent,pressure);
  let sampleAt=.5+(glass.shape.zw+select(offset,point,hasType))/frame.size;
  let pixels=sampleAt*dims;
  let footprint=max(length(dpdx(pixels)),length(dpdy(pixels)));
  if(d>0.7*aa){return vec4f(outside,1.);}
  var through=encode(sampleLight(sampleAt,max(0.,log2(max(1.,footprint*.55)))));
  if(!hasType && lift<.999 && lift>.001){
    let softness=(6.+returning*lift*4.)*(1.-lift);
    through=soften(point,extent,pressure,softness,aa,footprint);
  }
  let L=dot(through,vec3f(.2126,.7152,.0722));
  let tinted=through+glass.finish.x*amplitude*(1.-L)*mix(lift,1.,returning);
  let base=dot(tinted,vec3f(.2126,.7152,.0722));
  let key=lobe(-n.y,inset,glass.response.z,base);
  let fill=lobe(n.y,inset,glass.response.z,base);
  let glimmer=pow(abs(n.y),3.)*exp(-inset*.36);
  let rise=select(smoothstep(.32,.97,lift),smoothstep(.39,1.,lift),hasType);
  let shine=((key+fill)*.58+glimmer*select(.016,.021,hasType))*rise;
  let inner=mix(.18,.072,glass.finish.y)*exp(-inset/5.);
  let innerTop=select(.23,.046,hasType)*max(0.,-n.y)*(1.-smoothstep(6.,17.,inset));
  let shading=select(1.-ring-.05*max(0.,-n.y)*exp(-inset/4.)*lift,1.-inner-innerTop,hasType);
  let lit=tinted*shading+shine;
  let release=mix(.69,1.,smoothstep(.18,.24,lift));
  let transmission=mix(lift,lift*release+transition*.2*smoothstep(.18,.42,lift),returning);
  var color=mix(vec3f(1.),lit,transmission);
  color*=1.-ring*(1.-transmission)*.85;
  if(hasType){
    let bright=vec3f(105.,105.,111.)/255.;
    let under=mix(bright,lit,lift);
    let depth=.4*radius;
    let lensShift=log(1.+exp(.95*(depth-.2-inset)))/.95;
    let near=clamp(lensShift/depth,0.,1.);
    let refractNormal=n*vec2f(1.,.90);
    let disp=vec2f(-n.x*.018,n.y*.145)*lensShift;
    let read=uv-refractNormal*lensShift*lift/frame.size;
    let lod=log2(1.+near*1.2);
    let fringe=disp*lift/frame.size;
    let red=glyph(read+fringe,lod,1.);
    let green=glyph(read,lod,1.);
    let blue=glyph(read-fringe,lod,1.);
    color=mix(under,vec3f(1.),transferCoverage(vec3f(red,green,blue), lift));
  }
  return vec4f(mix(outside,color,edge),1.);
}`,
}
