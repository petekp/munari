// Hides every Genie window except one — the native reference must show only that figure.
// Another window's page presentation can stay visible for a moment after its slot is hidden;
// on m2 (Chrome 159, 2026-12-03) the quadrato window covered the circle in 4 of 16 cases.
export async function hideOtherWindows(page,win){
 await page.evaluate(async win=>{
  for(const slot of document.querySelectorAll('.gen-slot'))slot.style.visibility=slot.dataset.win===win?'':'hidden'
  const strayPaint=()=>[...document.querySelectorAll('.gen-slot')].filter(slot=>slot.dataset.win!==win).some(slot=>[...slot.querySelectorAll('.gen-page-presentation .gen-sheet')].some(sheet=>getComputedStyle(sheet).visibility==='visible'))
  const start=performance.now()
  while(strayPaint()){if(performance.now()-start>5000)throw Error('Another window still paints over the native reference');await new Promise(resolve=>requestAnimationFrame(resolve))}
 },win)
}
