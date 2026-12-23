// Neighbors of the typed field — a second field inside the clip that a region
// capture has to keep, however snapDOM copies it.
import assert from 'node:assert/strict'

export async function neighborCases(page,compare){
 await page.evaluate(()=>{const {form,input,source}=window.regionProof;input.id='duplicate-region-id';const near=document.createElement('input');near.id=input.id;near.placeholder='Nearby';near.dataset.munariAnchor='nearby';const a=form.getBoundingClientRect(),b=input.getBoundingClientRect();Object.assign(near.style,{position:'absolute',left:(b.right-a.left+2)+'px',top:(b.top-a.top)+'px',width:'22px',height:'39px'});form.append(near);window.regionProof.near=near;source.repaint({immediate:true})});await compare('neighbor')
 await page.keyboard.type('d');await compare('duplicate-id-unique-anchors',true)
 await page.evaluate(()=>{const {near,source}=window.regionProof;near.removeAttribute('id');near.removeAttribute('data-munari-anchor');source.repaint({immediate:true})});await compare('anonymous-neighbor')
 await page.keyboard.type('a');await compare('anonymous-neighbor-typing',true)
 await page.evaluate(()=>{window.regionProof.near.remove();window.regionProof.source.repaint({immediate:true})});await compare('neighbor-removed')
 // snapDOM copies a scrolled textarea as a <div>, so it cannot be found in a clipped clone by its tag.
 await page.evaluate(()=>{const {form,input,source}=window.regionProof;const near=document.createElement('textarea');near.placeholder='Nearby';near.id='scrolled-region-id';near.value='one\ntwo\nthree\nfour';const a=form.getBoundingClientRect(),b=input.getBoundingClientRect();Object.assign(near.style,{position:'absolute',left:(b.right-a.left+2)+'px',top:(b.top-a.top)+'px',width:'22px',height:'39px',resize:'none'});form.append(near);near.scrollTop=20;window.regionProof.near=near;source.repaint({immediate:true})});await compare('scrolled-textarea-neighbor')
 assert.ok(await page.evaluate(()=>window.regionProof.near.scrollTop)>0,'The neighbor textarea must be scrolled')
 await page.keyboard.type('s');await compare('scrolled-textarea-neighbor-typing',true)
 await page.evaluate(()=>{window.regionProof.near.remove();window.regionProof.source.repaint({immediate:true})});await compare('scrolled-textarea-removed')
}
