// Corner overlap — the element that covers the form's rounded corner while the
// probe checks that drawing over a reused background stays correct.
// run.mjs passes addBackgroundOverlap to page.evaluate, so it must not close
// over anything outside itself.
//
// It joins the form before the reused background is prepared: one more captured
// style renumbers snapDOM's classes, and the background is then prepared again
// instead of reused.

export function addBackgroundOverlap(){
  const {form,source}=window.regionProof
  const overlap=document.createElement('div')
  Object.assign(overlap.style,{position:'absolute',left:'1px',top:'1px',width:'80px',height:'80px',pointerEvents:'none'})
  form.append(overlap)
  window.regionProofBackgroundOverlap=overlap
  source.repaint({immediate:true})
}
