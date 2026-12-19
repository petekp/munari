// Anchor tilt — a tilted Surface that repaints while it rides the native
// route keeps its anchored objects mounted, standing on the last set read flat.
//
// The hazard: while the route rides, the host wears the presented pose as a
// matrix3d, and a paint read under a tilt reads `unmeasured`
// (decisions.md #136). A scope that treats that paint as incomplete clears the
// committed set, and every `Surface.Anchor` unmounts its children until a paint
// is read flat. Knobs' 22 anchored pieces sit on that path.
//
// The case rides flat first, so a set is committed from an unposed read, then
// tilts the mesh, recolors the content and sweeps its width. The canvas centre
// turning blue while the host still wears the tilt shows a paint read under
// the tilt reached the mesh. Every sampled frame must keep the set, at the
// width read flat, and the anchored child mounted. Flat again, one more
// resize must move the set to the new width, so a scope that froze would fail.
// Tilted once more, a second box named like the first makes the content
// invalid, which must clear the set and unmount the child under the tilt;
// naming each key once and lying flat brings them back.
//
// Limits: HTML-in-canvas only, because a rasterizing engine never rides. One
// pose, one Surface, one anchor; the blue-centre check reads one pixel.
import assert from 'node:assert/strict'
import {frameWait,pause} from './pageSteps.mjs'

const FLAT_WIDTH=300
const PARKED_WIDTH=360
const EDGE_LEFT=180
const ANSWER_FRAMES=180
// Frames sampled after the first blue one, for React to commit what that
// draw told the anchor scope.
const SETTLE_FRAMES=10

// Runs in the page. A matrix3d whose plane mapping is affine and
// axis-aligned is a flat ride; anything else on the host is a tilt.
const poseOf=()=>{
  const transform=window.__apiRegression.rig()?.transform??''
  const match=/^matrix3d\(([^)]*)\)$/.exec(transform)
  if(!match)return 'unposed'
  const m=match[1].split(',').map(Number)
  const flat=m[1]===0&&m[4]===0&&m[2]===0&&m[6]===0&&m[3]===0&&m[7]===0
  return flat?'flat':'tilted'
}

export async function anchorTiltCase(page){
  await page.waitForFunction(()=>window.__apiRegression.status?.presentation==='scene'&&window.__apiRegression.anchorSet&&window.__apiRegression.anchorMounts>0)
  await page.waitForFunction(`(${poseOf})()==='flat'`,{timeout:5000}).catch(async()=>{
    throw new Error(`the native route never rode flat: host transform ${JSON.stringify(await page.evaluate(()=>window.__apiRegression.rig()))}`)
  })
  await pause(page,150)
  const flat=await page.evaluate(()=>{const p=window.__apiRegression;return {paintedWidth:p.anchorSet?.paintedSize[0]??null,mounts:p.anchorMounts,unmounts:p.anchorUnmounts}})
  assert.equal(flat.paintedWidth,FLAT_WIDTH,`the flat ride committed no set at ${FLAT_WIDTH} px: ${JSON.stringify(flat)}`)

  await page.evaluate(()=>window.__apiRegression.setTilt(true))
  await page.waitForFunction(`(${poseOf})()==='tilted'`,{timeout:5000})
  await frameWait(page)
  const tilted=await page.evaluate(async({poseSource,answerFrames,settleFrames})=>{
    const p=window.__apiRegression,pose=new Function(`return (${poseSource})()`)
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
    const blue=()=>{const [r=0,,b=0]=p.centerPixel;return b>180&&r<80}
    const sample=()=>({pose:pose(),set:p.anchorSet!==null,paintedWidth:p.anchorSet?.paintedSize[0]??null,mounts:p.anchorMounts,unmounts:p.anchorUnmounts,blue:blue(),pageWidth:p.width})
    const rows=[]
    p.setTint(true)
    for(let width=320;width<=400;width+=20){p.setWidth(width);for(let i=0;i<2;i++){await frame();rows.push(sample())}}
    for(let i=0;i<answerFrames&&!rows.some(row=>row.blue);i++){await frame();rows.push(sample())}
    for(let i=0;i<settleFrames;i++){await frame();rows.push(sample())}
    await new Promise(resolve=>setTimeout(resolve,0));await frame();rows.push(sample())
    return rows
  },{poseSource:String(poseOf),answerFrames:ANSWER_FRAMES,settleFrames:SETTLE_FRAMES})
  assert.ok(tilted.every(row=>row.pose==='tilted'),`the host must wear the tilt through every sample: ${JSON.stringify(tilted)}`)
  assert.ok(tilted.some(row=>row.blue),`no paint read under the tilt reached the mesh in ${tilted.length} frames: ${JSON.stringify(tilted.at(-1))}`)
  const dropped=tilted.filter(row=>!row.set||row.unmounts!==flat.unmounts||row.mounts!==flat.mounts)
  assert.deepEqual(dropped,[],`anchored objects unmounted while the tilted Surface repainted: ${dropped.length} of ${tilted.length} frames`)
  const moved=tilted.filter(row=>row.paintedWidth!==FLAT_WIDTH)
  assert.deepEqual(moved,[],`the set must hold the width read flat while the host is tilted: ${moved.length} of ${tilted.length} frames`)

  await page.evaluate(()=>window.__apiRegression.setTilt(false))
  await page.waitForFunction(`(${poseOf})()!=='tilted'`,{timeout:5000})
  await page.evaluate(width=>window.__apiRegression.setWidth(width),PARKED_WIDTH)
  await page.waitForFunction(width=>window.__apiRegression.anchorSet?.paintedSize[0]===width,{timeout:5000},PARKED_WIDTH).catch(async()=>{
    throw new Error(`the set never moved to a paint read flat: ${JSON.stringify(await page.evaluate(()=>window.__apiRegression.anchorSet))}`)
  })
  const parked=await page.evaluate(()=>{const p=window.__apiRegression,set=p.anchorSet;return {paintedWidth:set?.paintedSize[0]??null,edgePx:set?set.anchors.edge.uMin*set.paintedSize[0]:null,mounts:p.anchorMounts,unmounts:p.anchorUnmounts}})
  assert.ok(Math.abs(parked.edgePx-EDGE_LEFT)<=0.01,`the set read flat misplaces the box: ${JSON.stringify(parked)}`)
  assert.equal(parked.unmounts,flat.unmounts,'the anchored child unmounted when the tilt ended')

  await page.evaluate(()=>window.__apiRegression.setTilt(true))
  await page.waitForFunction(`(${poseOf})()==='tilted'`,{timeout:5000})
  await page.evaluate(()=>window.__apiRegression.setTwin(true))
  const cleared=await page.waitForFunction(({poseSource,unmounts})=>{
    const p=window.__apiRegression,pose=new Function(`return (${poseSource})()`)()
    return p.anchorSet===null&&p.anchorUnmounts>unmounts&&{pose,unmounts:p.anchorUnmounts}
  },{timeout:5000},{poseSource:String(poseOf),unmounts:parked.unmounts}).then(handle=>handle.jsonValue()).catch(async()=>{
    throw new Error(`content that named a key twice kept the anchor set under the tilt: ${JSON.stringify(await page.evaluate(()=>{const p=window.__apiRegression;return {set:p.anchorSet?.paintedSize??null,unmounts:p.anchorUnmounts}}))}`)
  })
  assert.equal(cleared.pose,'tilted','the duplicate key must clear the set while the host wears the tilt')
  await page.evaluate(()=>window.__apiRegression.setTilt(false))
  await page.waitForFunction(`(${poseOf})()==='flat'`,{timeout:5000})
  await page.evaluate(()=>window.__apiRegression.setTwin(false))
  await page.waitForFunction(({width,mounts})=>{const p=window.__apiRegression;return p.anchorSet?.paintedSize[0]===width&&p.anchorMounts>mounts},{timeout:5000},{width:PARKED_WIDTH,mounts:parked.mounts}).catch(async()=>{
    throw new Error(`the set never came back once the content named each key once: ${JSON.stringify(await page.evaluate(()=>window.__apiRegression.anchorSet))}`)
  })
  return {flat,tiltedFrames:tilted.length,tiltedWidths:[...new Set(tilted.map(row=>row.pageWidth))],parked,twinCleared:cleared}
}
