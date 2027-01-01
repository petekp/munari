// Home words material — the tagline's own words as solid, lit letters.
//
// The law: every shape comes from the captured letters, so a word that is typed
// or selected changes with them. A pixel looks back through the slab of letters
// toward one vanishing point, and the first letter it meets is its side.
import { unlitSurfaceManifest, type MaterialManifest } from '@petepetrash/munari/gpu'

export interface WordsUniforms {
  /** [left, top, right, bottom] in px from the Surface's corner. */
  solid: readonly number[]
  shaded: readonly number[]
  /** [x, y] in px where the letters' depth runs to, how deep they are, and their size against a 164 px type. */
  eye: readonly number[]
  /** [how solid, how shaded, where the joined part ends in px, seconds]. */
  state: readonly number[]
}
const LAYERS = 36
const layers = Array.from({ length: LAYERS }, (_, i) => `
  if(hit<0.){ let s=${((i + 1) / LAYERS).toFixed(5)}; let k=solidInk(back(q,s)); if(k>.5){hit=s;} else {soft=max(soft,k);} }`).join('')
const ring = (px: number) => Array.from({ length: 8 }, (_, i) => {
  const a = (i / 8) * Math.PI * 2 + px
  return `{let o=vec2f(${Math.cos(a).toFixed(4)},${Math.sin(a).toFixed(4)}); let k=ink(p+o*${px.toFixed(2)}*w.eye.w); g-=o*k; h+=k;}`
}).join('\n')

const wgsl = unlitSurfaceManifest.wgsl.split('@fragment')[0] + /* wgsl */ `
struct Words { solid:vec4f, shaded:vec4f, eye:vec4f, state:vec4f }
@group(1) @binding(0) var<uniform> w: Words;

fn paint(p:vec2f)->vec4f {
  let uv=p/frame.size;
  let c=textureSampleLevel(tex,samp,frame.paintOrigin.xy+uv*frame._r1.zw,0.);
  return select(vec4f(0.),c,all(uv>=vec2f(0.))&&all(uv<=vec2f(1.)));
}
// Only black ink is a letter. A caret, a focus ring and a selection have one bright channel, so they stay flat.
fn ink(p:vec2f)->f32 { let c=paint(p); return clamp(c.a-max(c.r,max(c.g,c.b))*1.25,0.,1.); }
fn within(p:vec2f,r:vec4f)->f32 { return select(0.,1.,all(p>=r.xy)&&all(p<=r.zw)); }
fn joined(p:vec2f)->f32 { return smoothstep(40.,-40.,p.x+.35*p.y-w.state.z); }
fn solidity(p:vec2f)->f32 { return max(within(p,w.solid)*w.state.x,select(0.,1.,joined(p)>.5)); }
fn shade(p:vec2f)->f32 { return max(within(p,w.shaded)*w.state.y,joined(p)); }
fn solidInk(p:vec2f)->f32 { return ink(p)*step(.01,solidity(p)); }
fn back(q:vec2f,s:f32)->vec2f { return w.eye.xy+(q-w.eye.xy)/(1.-w.eye.z*s); }

fn flow(p:vec2f,t:f32)->vec2f {
  var v=p*.0075/w.eye.w;
  v+=.9*vec2f(sin(v.y*1.7+t*.9),cos(v.x*1.3-t*.7));
  v+=.55*vec2f(sin(v.y*2.9-t*.6),cos(v.x*2.3+t*.8));
  return v;
}
// A letter's face as a soft pillow: its slope, and how far inside the edge it is.
fn pillow(p:vec2f)->vec3f {
  var g=vec2f(0.); var h=0.;
  ${ring(3)}
  ${ring(7)}
  ${ring(12)}
  return vec3f(g/7.,h/24.);
}
// Lacquer over a slow sunset of colors, with a bright horizon that bends over each stroke.
fn film(p:vec2f,slope:vec2f,t:f32)->vec3f {
  let v=flow(p,t);
  let n=normalize(vec3f(slope*1.25+.16*vec2f(sin(v.x*1.6),cos(v.y*1.6)),1.));
  let x=fract(v.x*.085+v.y*.06+.22*n.x-.3*n.y+.1);
  let a=vec3f(.20,.10,.95); let b=vec3f(.98,.16,.52); let c=vec3f(1.,.56,.12); let d=vec3f(.10,.72,.92);
  var color=mix(a,b,smoothstep(0.,.3,x));
  color=mix(color,c,smoothstep(.28,.55,x));
  color=mix(color,d,smoothstep(.55,.8,x));
  color=mix(color,a,smoothstep(.8,1.,x));
  let up=-n.y;
  let horizon=smoothstep(.02,.16,up+.05*sin(v.x*2.))*(1.-smoothstep(.3,.62,up));
  let half=normalize(normalize(vec3f((w.eye.xy-p)/(420.*w.eye.w),1.))+vec3f(0.,0.,1.));
  return color*(.82-.5*smoothstep(0.,.5,n.y))+.55*horizon*vec3f(1.,.97,.95)+.7*pow(max(0.,dot(n,half)),60.)*smoothstep(.05,.3,length(slope));
}

@fragment fn fsMain(@location(0) uv:vec2f)->@location(0) vec4f {
  let q=vec2f(uv.x,1.-uv.y)*frame.size;
  let t=w.state.w;
  let page=paint(q);
  let isNear=all(q>w.solid.xy-170.)&&all(q<w.solid.zw+170.);
  let unified=w.state.z>-900.;
  var under=page;
  let depth=w.eye.z;
  let front=ink(q);
  let s0=solidity(q);
  if(depth>.001&&(isNear||unified)){
    // The shadow the slab leaves on the page behind it.
    let far=back(q,1.12);
    var fall=0.;
    ${Array.from({ length: 26 }, (_, i) => { const a = i * 2.399963, r = 22 * Math.sqrt((i + 0.5) / 26); return `fall+=solidInk(far+w.eye.w*vec2f(${(Math.cos(a) * r).toFixed(2)},${(Math.sin(a) * r + 10).toFixed(2)}));` }).join('\n    ')}
    under=vec4f(under.rgb,max(under.a,.3*smoothstep(0.,1.,fall/26.)));
    if(front*step(.01,s0)<.98){
      var hit=-1.; var soft=0.;
      ${layers}
      if(hit>0.){
        var a=hit-${(1 / LAYERS).toFixed(5)}; var b=hit;
        ${Array.from({ length: 4 }, () => `{let m=.5*(a+b); if(solidInk(back(q,m))>.5){b=m;}else{a=m;}}`).join('\n        ')}
        let p=back(q,b);
        let e=1.5;
        var n=-vec2f(ink(p+vec2f(e,0.))-ink(p-vec2f(e,0.)),ink(p+vec2f(0.,e))-ink(p-vec2f(0.,e)));
        n=n/max(.001,length(n));
        let sun=normalize(vec2f(-.5,-.86));
        let lit=.5+.5*dot(n,sun);
        let warm=mix(vec3f(.36,.02,.10),vec3f(1.,.47,.16),lit*lit)*(1.-.42*b);
        let cool=mix(vec3f(.10,.03,.34),mix(vec3f(.95,.2,.55),vec3f(1.,.6,.25),lit),lit)*(1.-.4*b);
        under=vec4f(mix(warm,cool,joined(p)),1.);
      } else { under=vec4f(under.rgb*(1.-soft)+vec3f(.55,.1,.12)*soft,max(under.a,soft)); }
    }
  }
  let m=max(shade(q),s0);
  if(m<=0.){ return vec4f(under.rgb*(1.-page.a)+page.rgb,max(under.a,page.a)); }
  // A shaded word's edge moves like a liquid's.
  let wet=shade(q)*(1.-step(.5,joined(q)));
  let p=q+wet*1.6*w.eye.w*vec2f(sin(q.y*.045/w.eye.w+t*2.1),cos(q.x*.04/w.eye.w-t*1.7));
  let here=mix(front,ink(p),wet);
  let body=pillow(p);
  let red=vec3f(1.,.27,.10)+.34*max(0.,dot(body.xy,normalize(vec2f(-.5,-.86))))-.22*max(0.,-dot(body.xy,normalize(vec2f(-.5,-.86))));
  let face=mix(mix(vec3f(0.),red,min(1.,s0)),film(p,body.xy,t),shade(q));
  return vec4f(under.rgb*(1.-here)+face*here,max(under.a,here));
}
`

const size = 64
export const wordsMaterial: MaterialManifest<WordsUniforms> = {
  ...unlitSurfaceManifest,
  name: 'home-words',
  wgsl,
  readsKeyLight: false,
  readsKeyLightPosition: false,
  readsCameraPosition: false,
  customUniforms: {
    initial: { solid: [0, 0, 0, 0], shaded: [0, 0, 0, 0], eye: [0, 0, 0, 0], state: [0, 0, -999, 0] },
    byteSize: size,
    pack(values, view, offset) {
      const all = [...values.solid, ...values.shaded, ...values.eye, ...values.state]
      all.forEach((value, i) => view.setFloat32(offset + i * 4, value, true))
    },
  },
}
