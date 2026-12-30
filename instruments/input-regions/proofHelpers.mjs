// Proof helpers — page functions the input-region probe installs once its
// source exists: a page with no caret, capture and background-cache counters, and the full capture of the
// capture root that style fixtures compare before and after a change. Also the
// wait for an error a case caused.
// run.mjs passes installProofHelpers to page.evaluate, so it must not close
// over anything outside itself.

/** Waits until the page has reported an error that contains `text`. */
export const errorReported=(page,text)=>page.waitForFunction(text=>window.regionProofErrors.some(error=>error.includes(text)),{},text)

export function installProofHelpers(){
 // The source draws the page's caret on its capture (decisions.md #140), and the
 // reference capture has none. With no caret on the page, any pixel that differs
 // is the capture's own.
 const noCaret=document.createElement('style');noCaret.textContent='*{caret-color:transparent!important}';document.head.append(noCaret);window.regionProofNoCaret=noCaret
 window.regionProofTakeBackgroundCounts=()=>{
  const counts={}
  for(const name of ['Calls','Hits','Preparations','PreparedPaints','Fallbacks','BudgetFallbacks','ViewportFallbacks']){
   counts['background'+name]=window['regionProofBackground'+name]??0
   window['regionProofBackground'+name]=0
  }
  counts.frozenBackgrounds=window.regionProofFrozenBackgrounds??0;window.regionProofFrozenBackgrounds=0
  return counts
 }
 window.regionProofTakeCaptureCounts=()=>{
  const counts={}
  for(const name of ['SvgHits','SvgAttempts','TextHits','TextAttempts','TextPreparations','StyleCacheHits','StyleSerializations','FrozenStyles','StyleIntegrityChecks']){
   counts[name[0].toLowerCase()+name.slice(1)]=window['regionProof'+name]??0
   window['regionProof'+name]=0
  }
  counts.styleMismatches=window.regionProofStyleMismatches??[];window.regionProofStyleMismatches=[]
  return counts
 }
 window.regionProofReadStylePixels=async()=>{
  const {source,form}=window.regionProof,frame=form.parentElement
  const canvas=source.canvas,image=await window.regionProofFull(frame,canvas.width/frame.offsetWidth,canvas.height/frame.offsetHeight)
  const ref=document.createElement('canvas');ref.width=canvas.width;ref.height=canvas.height
  const context=ref.getContext('2d',{willReadFrequently:canvas.getContext('2d').getContextAttributes().willReadFrequently})
  context.drawImage(image,0,0,image.width,image.height)
  return {pixels:context.getImageData(0,0,ref.width,ref.height).data,width:ref.width,height:ref.height,value:window.regionProof.input.value}
 }
}
