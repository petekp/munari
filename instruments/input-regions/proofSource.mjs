// Proof source — the page function that builds the input-region probe's
// DOM texture source over the Controls board and records every read the
// probe must wait for. run.mjs passes installProofSource to page.evaluate,
// so it must not close over anything outside itself.

export async function installProofSource(root){
  await document.fonts.ready
  // snapDOM copies slider rules into every capture, with their media query.
  // Every background case then also proves that such a query keeps the reuse.
  const thumb=document.createElement('style');thumb.textContent='@media(min-width:1px){.region-proof-absent::-webkit-slider-thumb{width:44px}}';document.head.append(thumb)
  const {createDomTextureSource}=await import(root+'/packages/react/src/advanced.ts')
  const form=document.querySelector('.controls-board');form.remove();window.regionProofCalls=[];window.regionProofErrors=[];window.regionProofPristineForm=form.cloneNode(true)
  const source=createDomTextureSource(form,760,540,{scale:2,onError:error=>window.regionProofErrors.push(String(error))})
  document.getElementById('root').append(source.host);source.setHostPainted(true)
  window.regionProof={source,form,input:form.querySelector('[data-munari-anchor="field:project"]')}
  window.regionProofRequiredRead=source.nextRead()
  document.addEventListener('input',event=>{if(form.contains(event.target))window.regionProofRequiredRead=Math.max(window.regionProofRequiredRead,source.nextRead())},true)
  for(const name of ['repaint','setScale','setSize']){
   const original=source[name].bind(source)
   source[name]=(...args)=>{const read=source.nextRead(),before=JSON.stringify([source.size(),source.rasterScale()]);const result=original(...args);if(name==='repaint'||before!==JSON.stringify([source.size(),source.rasterScale()]))window.regionProofRequiredRead=Math.max(window.regionProofRequiredRead,read);return result}
  }

}
