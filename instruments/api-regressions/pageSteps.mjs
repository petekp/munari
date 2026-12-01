// Page steps — the waits and the state read every api-regressions case uses.
export const frameWait=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
export const pause=(page,ms)=>page.evaluate(ms=>new Promise(resolve=>setTimeout(resolve,ms)),ms)
export const read=page=>page.evaluate(()=>{
  const p=window.__apiRegression
  return {frames:p.frames,revisions:p.revisions,pixels:p.pixels,capture:p.capture(),status:p.status,errors:p.errors,mounts:p.mounts}
})
// How long a read may go unanswered before the renderer counts as crashed.
export const ANSWER_MS=3000
