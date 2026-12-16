// Lamp backdrop — native viewport paint plus the canvases already drawn behind it.
// Glass must bend actual text and images. The mirror never owns native input;
// live canvases are sampled after their frame, and the lamp excludes itself (#52).
import * as THREE from 'three'
import {uniform} from 'three/tsl'
import {captureAvailable,createDomTextureSource,PARKED_HOST_ATTRIBUTE,type DomTextureSource} from '@petepetrash/munari/advanced'
import {type LightFlyerStore,type LightFlyer} from './lightFlyer'
import {lampPixelRatio,watchLampViewport} from './lightLampViewport'
import {LAMP_CANVAS_LAYERS,type LampBackdropValues} from './lightLampGlassNodes'
import {disposeSlot,fillSlot,textureSlot} from './lightPlaceholder'

const OMIT=`.light-host,.light-scene,.light-handle,[data-lamp-capture],[${PARKED_HOST_ATTRIBUTE}],script,style,link,meta`
const EVENTS=['input','change','focusin','focusout','pointerover','pointerout','pointerdown','pointerup','load','transitionend']

function copyViewport(page:HTMLElement,width:number,height:number){
  // SAFETY: cloning an HTMLElement preserves its concrete element kind.
  const clone=page.cloneNode(true) as HTMLElement
  const originals=[page,...page.querySelectorAll('*')],copies=[clone,...clone.querySelectorAll('*')]
  originals.forEach((original,index)=>{
    const copy=copies[index]!
    // Omitted before the canvas swap below, which would hide a parked canvas host from OMIT.
    if(copy.closest(OMIT))return
    copy.removeAttribute('id');copy.removeAttribute('for');copy.removeAttribute('autofocus');copy.removeAttribute('form');copy.removeAttribute('name')
    // An inert picture must not identify itself as another live Surface.
    copy.removeAttribute('data-api-live')
    copy.toggleAttribute('data-hover',original.matches(':hover')||original.hasAttribute('data-hover'))
    copy.toggleAttribute('data-active',original.matches(':active')||original.hasAttribute('data-active'))
    copy.toggleAttribute('data-focus-visible',original.matches(':focus-visible'))
    for(const name of copy.getAttributeNames())if(name.startsWith('on'))copy.removeAttribute(name)
    if(original instanceof HTMLInputElement&&copy instanceof HTMLInputElement){copy.value=original.value;copy.checked=original.checked;copy.name=''}
    if(original instanceof HTMLTextAreaElement&&copy instanceof HTMLTextAreaElement)copy.value=original.value
    if(original instanceof HTMLSelectElement&&copy instanceof HTMLSelectElement)copy.selectedIndex=original.selectedIndex
    if(original instanceof HTMLImageElement&&copy instanceof HTMLImageElement){copy.loading='eager';copy.src=original.currentSrc||original.src}
    if(original instanceof HTMLCanvasElement||original instanceof HTMLVideoElement){
      const blank=document.createElement('div'),css=getComputedStyle(original)
      blank.style.cssText=`display:${css.display};position:${css.position};width:${css.width};height:${css.height};inset:${css.top} ${css.right} ${css.bottom} ${css.left};`
      copy.replaceWith(blank)
    }
  })
  for(const node of clone.querySelectorAll(OMIT))node.remove()
  clone.style.cssText=`position:relative;inset:auto;width:${width}px;height:${height}px;overflow:hidden;margin:0;pointer-events:none;`
  const inner=clone.querySelector<HTMLElement>('.light-inner')
  const original=page.querySelector<HTMLElement>('.light-inner')
  if(inner&&original){
    const r=original.getBoundingClientRect(),base=page.getBoundingClientRect()
    inner.style.position='absolute';inner.style.left=`${r.left-base.left}px`;inner.style.top=`${r.top-base.top}px`
    inner.style.margin='0';inner.style.width=`${original.offsetWidth}px`;inner.style.maxWidth='none';inner.style.boxSizing='border-box'
  }
  return clone
}

export function createLampBackdrop(page:HTMLElement,wake:()=>void,flyer:LightFlyerStore){
  const values:LampBackdropValues={
    page:textureSlot(),pageReady:uniform(0),
    viewport:uniform(new THREE.Vector2(1,1)),
    pageLight:textureSlot([255,255,255,255]),pageLightRect:uniform(new THREE.Vector4()),
    layers:Array.from({length:LAMP_CANVAS_LAYERS},()=>textureSlot()),
    layerRects:Array.from({length:LAMP_CANVAS_LAYERS},()=>uniform(new THREE.Vector4())),layerCount:uniform(0,'int'),
  }
  const wrapper=document.createElement('div');wrapper.dataset.lampCapture='';wrapper.className='light-theme';wrapper.inert=true;wrapper.setAttribute('aria-hidden','true')
  wrapper.style.cssText='position:relative;display:block;visibility:visible;margin:0;padding:0;border:0;overflow:hidden;container:demo / size;'
  let source:DomTextureSource|null=null,texture:THREE.CanvasTexture|null=null,lightTexture:THREE.CanvasTexture|null=null
  let alive=true,mirrorFrame=0,paintFrame=0,paintedWidth=0,paintedHeight=0,allocation='',stopPaint=()=>{},waitingPaint=false,captureFailed=false
  const layers=new Map<HTMLCanvasElement,THREE.CanvasTexture>()
  const allocations=new WeakMap<THREE.Texture,string>()
  let sampledFlyer:LightFlyer|null=null
  const upload=(texture:THREE.CanvasTexture,canvas:HTMLCanvasElement)=>{
    const size=`${canvas.width}:${canvas.height}`
    if(allocations.get(texture)!==size){texture.dispose();allocations.set(texture,size)}
    texture.needsUpdate=true
  }
  // The installed engine, not the raw trial probe: this backdrop works under
  // any engine that can make a source, and asking the platform directly would
  // leave it blank in every browser the second engine exists for.
  const supported=captureAvailable()
  const schedule=()=>{if(alive&&supported&&!mirrorFrame)mirrorFrame=requestAnimationFrame(mirror)}
  const mirror=()=>{
    mirrorFrame=0;if(!alive)return
    waitingPaint=true
    const width=Math.max(1,page.clientWidth),height=Math.max(1,page.clientHeight)
    // The capture host is outside DemoHost. Carry resolved theme values and
    // container dimensions so its copy uses the same layout and colours.
    const styles=getComputedStyle(page)
    for(const name of styles)if(name.startsWith('--'))wrapper.style.setProperty(name,styles.getPropertyValue(name))
    wrapper.style.width=`${width}px`;wrapper.style.height=`${height}px`
    wrapper.replaceChildren(copyViewport(page,width,height))
    if(!source){
      source=createDomTextureSource(wrapper,width,height,{label:'light-lamp-backdrop',scale:lampPixelRatio(),onError:()=>{values.pageReady.value=0;captureFailed=true;waitingPaint=false;wake()}})
      texture=new THREE.CanvasTexture(source.canvas);texture.colorSpace=THREE.NoColorSpace;texture.premultiplyAlpha=true
      texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;texture.magFilter=THREE.LinearFilter
      // Chrome cannot read a capture canvas before its first paint (surfaceSourceTexture.ts).
      texture.source.dataReady=false
      values.page.value=texture
      stopPaint=source.subscribePaint(receipt=>{
        cancelAnimationFrame(paintFrame)
        // Chrome completes the paint after onpaint; upload on the next frame.
        paintFrame=requestAnimationFrame(()=>{
          paintFrame=0;if(!alive||!source||!texture)return
          const key=`${source.canvas.width}:${source.canvas.height}`
          if(key!==allocation){texture.dispose();allocation=key}
          texture.source.dataReady=true;texture.needsUpdate=true
          ;[paintedWidth,paintedHeight]=receipt.paintedSize
          values.pageReady.value=paintedWidth===page.clientWidth&&paintedHeight===page.clientHeight?1:0
          waitingPaint=false
          captureFailed=false
          wake()
        })
      })
    }else{source.setSize(width,height);source.setScale(lampPixelRatio())}
    source.repaint()
  }
  const relevant=(target:EventTarget|null)=>target instanceof Element&&!target.closest(OMIT)&&!target.closest('canvas,.postcard-canvas')
  const mutations=new MutationObserver(records=>{if(records.some(r=>relevant(r.target instanceof Element?r.target:r.target.parentElement)))schedule()})
  const resize=new ResizeObserver(schedule)
  const event=(e:Event)=>{if(relevant(e.target))schedule()}
  let captureRatio=lampPixelRatio()
  const stopViewport=supported?watchLampViewport(()=>{
    const ratio=lampPixelRatio()
    if(ratio!==captureRatio){captureRatio=ratio;schedule()}
  }):()=>{}
  if(supported){
    mutations.observe(page,{subtree:true,childList:true,attributes:true,characterData:true});resize.observe(page)
    const theme=page.closest('[data-demo-host]')
    if(theme)mutations.observe(theme,{attributes:true,attributeFilter:['class','style']})
    const inner=page.querySelector('.light-inner');if(inner)resize.observe(inner)
    for(const name of EVENTS)page.addEventListener(name,event,true)
    page.addEventListener('scroll',schedule,{passive:true});window.addEventListener('resize',schedule)
    void document.fonts.ready.then(()=>{if(alive)schedule()});schedule()
  }
  return {
    values,
    // A failed capture leaves the glass with reflections and emission, as an
    // unsupported one does (decisions.md #52). Waiting on it held the whole
    // opening until the late deadline turned the page native, and the source
    // reports a repeated failure only once, so a retry pending after one never
    // settles.
    ready:()=>!supported||captureFailed||(!waitingPaint&&!mirrorFrame&&!paintFrame&&values.pageReady.value===1),
    /** Takes the lamp's light canvas and the page's canvases; false while a page capture is pending. */
    update(light:HTMLCanvasElement|null):boolean{
      const width=page.clientWidth,height=page.clientHeight,base=page.getBoundingClientRect();values.viewport.value.set(width,height)
      if(paintedWidth!==width||paintedHeight!==height)values.pageReady.value=0
      // Without a capture to wait for, declining would ask for a redraw every
      // frame and the lamp would never rest.
      if(values.pageReady.value<.5)return !supported||captureFailed
      if(light){
        if(lightTexture?.image!==light){lightTexture?.dispose();lightTexture=new THREE.CanvasTexture(light);lightTexture.colorSpace=THREE.NoColorSpace;lightTexture.generateMipmaps=false;lightTexture.minFilter=THREE.LinearFilter;values.pageLight.value=lightTexture}
        upload(lightTexture,light)
        const r=light.getBoundingClientRect();values.pageLightRect.value.set(r.left-base.left,height-(r.bottom-base.top),r.width,r.height)
      }
      const visible=[...page.querySelectorAll('canvas')].filter(canvas=>{
        if(canvas.closest(OMIT))return false
        if(canvas.closest('.postcard-canvas')&&flyer.read()?.kind!=='scene')return false
        const r=canvas.getBoundingClientRect();if(!r.width||!r.height||r.bottom<base.top||r.top>base.bottom)return false
        for(let node:HTMLElement|null=canvas;node&&node!==page;node=node.parentElement){const css=getComputedStyle(node);if(css.visibility==='hidden'||css.display==='none'||css.opacity==='0')return false}
        return true
      }).slice(-LAMP_CANVAS_LAYERS)
      values.layerCount.value=visible.length
      for(const layer of values.layers)fillSlot(layer,null)
      visible.forEach((canvas,index)=>{
        let layer=layers.get(canvas)
        if(!layer){layer=new THREE.CanvasTexture(canvas);layer.colorSpace=THREE.NoColorSpace;layer.premultiplyAlpha=true;layer.generateMipmaps=false;layer.minFilter=THREE.LinearFilter;layers.set(canvas,layer)}
        // A demand-rendered postcard can hold still while the lamp moves.
        // Keep its last completed draw; its canvas may have been cleared since.
        if(!canvas.closest('.postcard-canvas')||sampledFlyer!==flyer.read()){
          upload(layer,canvas)
          if(canvas.closest('.postcard-canvas'))sampledFlyer=flyer.read()
        }
        values.layers[index]!.value=layer
        const r=canvas.getBoundingClientRect();values.layerRects[index]!.value.set(r.left-base.left,height-(r.bottom-base.top),r.width,r.height)
      })
      for(const [canvas,layer]of layers)if(!canvas.isConnected){layer.dispose();layers.delete(canvas)}
      return true
    },
    dispose(){
      alive=false;cancelAnimationFrame(mirrorFrame);cancelAnimationFrame(paintFrame);mutations.disconnect();resize.disconnect();stopPaint();stopViewport()
      for(const name of EVENTS)page.removeEventListener(name,event,true)
      page.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule)
      source?.dispose();texture?.dispose();lightTexture?.dispose();for(const texture of layers.values())texture.dispose();layers.clear();disposeSlot(values.page);disposeSlot(values.pageLight);values.layers.forEach(disposeSlot)
    },
  }
}

export type LampBackdrop=ReturnType<typeof createLampBackdrop>
