// Capsule optics — screen-space refraction on the shared canvas backdrop.
// Its pixels are linear light. Encode only the final composite (#80).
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
  optics: [0.44, 1, 0.035, 0.1],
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
  let k=min(span,.53*r);
  let x=abs(p.x)-span;
  let t=clamp(.5+x/(2.*max(.001,k)),0.,1.);
  let s=select(k*t*t*t*(2.-t),x,x>k);
  return vec3f(sign(p.x)*s,p.y,t*t*(3.-2.*t));
}
fn pow2(x:f32)->f32 {return x*x;}
fn transmission(uv:vec2f,spread:vec2f,foot:vec2f,lod:f32)->vec3f {
  let low=sampleLight(uv-foot*.36,lod);
  let high=sampleLight(uv+foot*.36,lod);
  let middle=.5*(low+high);
  let red=sampleLight(uv+spread-foot*.19,lod).r + sampleLight(uv+spread+foot*.19,lod).r;
  let blue=sampleLight(uv-spread-foot*.19,lod).b + sampleLight(uv-spread+foot*.19,lod).b;
  return mix(middle,vec3f(red*.5,middle.g,blue*.5),.68);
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
  let front=max(0.,facing);
  let back=max(0.,-facing);
  let shadowD=length(cap(p+light*(4.+lift*7.+radius*.062),segment,radius).xy)-radius;
  let softness=radius*(.23+.16*lift);
  let shadow=(.245+.125*lift)*exp(-max(shadowD,0.)/softness)
    +.122*exp(-max(shadowD+1.,0.)/(6.+lift*4.))
    +.145*exp(-max(d,0.)/2.8);
  let edgeGlow=back*back*(.034*bell((d-1.4)*.53)+.023*bell(d/7.));
  let ambient=glass.finish.w;
  let fade=1.-smoothstep(.44,.89,d/(radius*(1.+.46*lift)));
  let outside=vec4f(vec3f(.042,.050,.073)*shadow+vec3f(.85,.94,1.)*edgeGlow,shadow+edgeGlow*.45)*ambient*fade;

  // At the steep rim, one screen pixel can cover several source pixels. A
  // single sample there makes narrow strokes flicker when they scroll.
  let shoulder=max(2.,radius*glass.optics.x*(1.+.1*lift));
  let t=clamp(1.-inset/shoulder,0.,1.);
  let fall=t*t*t;
  let height=sqrt(max(.0004,1.-fall));
  let slope=1.35*t*t/height;
  let dome=p/vec2f(hw,radius);
  let surfaceTilt=flow*vec2f(-.086,-.104)+glass.touch.zw*.014;
  let incline=boundary*slope+surfaceTilt+(.006+.024*lift)*dome-spot*contact*press*.11/radius;
  let normal=normalize(vec3f(incline,1.));
  let ray=refract(vec3f(0.,0.,-1.),normal,1./1.475);
  let thickness=glass.optics.y*radius*(1.+lift*.11-press*.07);
  let refracted=ray.xy/max(.2,-ray.z)*thickness*(.84+.16*height);
  let magnification=glass.optics.z*(1.+.15*press);
  let bend=refracted-p*(magnification/(1.+magnification));
  let offset=basis*(bend*stretch);
  let sampleAt=screenUv+offset/frame.viewport;
  let gx=dpdx(sampleAt)*dims;
  let gy=dpdy(sampleAt)*dims;
  let axis=select(gy,gx,dot(gx,gx)>dot(gy,gy));
  let width=clamp(length(axis),1.,30.);
  let footprint=axis/width*min(max(0.,width-1.),24.)/dims;

  if(cov<=0.){return outside;}
  let frost=glass.finish.x/aa*(1.-t*.72);
  let blur=max(frost*.86,width*.35);
  let level=clamp(log2(max(1.,blur)),0.,4.);
  let shift=basis*refracted*glass.optics.w/frame.viewport;
  var source=transmission(sampleAt,shift,footprint,level);
  if(frost>.001){
    let j=vec2f(.71,.29)*frost/dims;
    let k=vec2f(-j.y*dims.y/dims.x,j.x*dims.x/dims.y);
    let surround=.25*(sampleLight(sampleAt+j,level)+sampleLight(sampleAt-j,level)+sampleLight(sampleAt+k,level)+sampleLight(sampleAt-k,level));
    source=mix(source,surround,.72*smoothstep(0.,.68,frost));
  }

  let reflection=reflect(vec3f(0.,0.,-1.),normal);
  let side=vec2f(-light.y,light.x);
  let follow=screenUv-.5;
  let line=reflection.xy+.24*follow+.15*dome;
  let along=dot(line,side);
  let across=dot(line,light);
  let key=bell((across-.90)/.145)*bell((along+.26)/.38);
  let bounce=bell((across+.94)/.08)*bell((along-.56)/.48);
  let fresnel=.025+.45*pow(1.-normal.z,5.);
  let sheen=glass.finish.z;
  let flash=contact*(.21*glass.shape.w+.56*press);
  let aim=normalize(light+surfaceTilt+follow*.13+.07*dome);
  let streak=abs(dot(boundary,aim));
  let rimLight=pow(streak,14.);
  let glancing=pow(abs(dot(boundary,normalize(side+.34*follow+.067*dome))),21.);
  let feather=min(1.,radius/36.);
  let reflected=vec3f(.86,.908,1.)*(.024+.34*key+.3*bounce+flash*.22);
  let hot=clamp(sheen*(fresnel+.14*key+.12*bounce),0.,1.);
  let roughness=clamp(glass.finish.x*.12,0.,1.);
  let polish=bell((d+.4*aa)/(.29+aa*.49));
  let lip=polish*(.074+1.65*rimLight+1.32*glancing+flash*.50);
  let caustic=glass.finish.y*(back*back+.21*front*front)*(.14*bell((t-.81)/.128)+.04*bell((t-.66)/.24));
  let colorAvg=dot(source,vec3f(.2126,.7152,.0722));
  let liftInk=vec3f(.016,.017,.019)*sheen*(.98-.41*roughness);
  let room=vec3f(.91,.965,1.)*(.005+.12*key+.11*bounce+.035*flash);
  let transmitted=source*mix(vec3f(1.055,1.067,1.080),vec3f(.95,.964,.98),roughness);
  let resilient=transmitted+liftInk*(1.+.8*pow2(streak)*t)+room*sheen;
  let edgeDark=clamp(polish*(.35+.32*streak)+.14*pow(t,6.),0.,1.);
  var color=mix(resilient,reflected,hot)*(1.-sheen*edgeDark);
  let inner=bell((d+1.3)/1.75)*(.26*rimLight+.14*glancing+.026*pow2(streak));
  color+=vec3f(.985,.998,1.)*(lip+inner+.022*flash)*sheen*(1.-roughness*.27);
  color+=vec3f(.9,.95,1.)*caustic*(.13+glancing+rimLight)*feather;
  color+=vec3f(.98,.98,1.)*colorAvg*(1.-colorAvg)*sheen*.018;
  return mix(outside,vec4f(encode(color),1.),cov);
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
