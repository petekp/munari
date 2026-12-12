// @vitest-environment happy-dom
// Display-density contracts: default output follows native pixels, including CSS scale.
import { expect, it } from 'vitest'
import { counterSurfaceCanvasScale, matchedSurfaceDensity, surfaceCanvasPixelRatio, surfaceQualityRenderScale } from './surfacePixelDensity'
it('uses native DPR without the inherited two-times ceiling and preserves explicit choices',()=>{
 expect(surfaceCanvasPixelRatio(undefined,3,1,1)).toBe(3)
 expect(surfaceCanvasPixelRatio(undefined,2,1.2,1)).toBe(2.4)
 expect(surfaceCanvasPixelRatio(1,3,1,1)).toBe(1)
 expect(surfaceCanvasPixelRatio([1,2],3,1,1)).toBe(2)
})
it('measures each axis instead of exaggerating the diagonal of a wide quad',()=>{
 expect(matchedSurfaceDensity([440,280],{left:20,top:30,width:440,height:280},{left:0,top:0,width:1100,height:900},[2200,1800])).toBe(2)
})
// The axes disagree, 2.4 against 1.7, first across and then down. Reading one axis fails one of the two.
it('takes the denser axis when a non-uniform scale makes the two disagree',()=>{
 expect(matchedSurfaceDensity([440,280],{left:20,top:30,width:528,height:238},{left:0,top:0,width:816,height:391},[1632,782])).toBeCloseTo(2.4)
 expect(matchedSurfaceDensity([280,440],{left:20,top:30,width:238,height:528},{left:0,top:0,width:391,height:816},[782,1632])).toBeCloseTo(2.4)
})
it('draws each level at its share of the native ratio, never below one pixel per CSS pixel unless the screen has fewer',()=>{
 const levels=[1,0.75,0.5]
 const table:[number,number[]][]=[[0.67,[0.67,0.67,0.67]],[1,[1,1,1]],[1.25,[1.25,1,1]],[1.5,[1.5,1.125,1]],[2,[2,1.5,1]],[2.5,[2.5,1.875,1.25]],[3,[3,2.25,1.5]]]
 for(const [native,expected] of table)expect(levels.map(scale=>surfaceCanvasPixelRatio(undefined,native,1,scale))).toEqual(expected)
})
it('clamps the scaled ratio with a dpr range, lets a numeric dpr replace it, and applies the display scale last',()=>{
 expect(surfaceCanvasPixelRatio([1,2],3,1,0.75)).toBe(2)
 expect(surfaceCanvasPixelRatio([1.5,3],2,1,0.5)).toBe(1.5)
 expect(surfaceCanvasPixelRatio(2,3,1,0.5)).toBe(2)
 expect(surfaceCanvasPixelRatio(undefined,2,1.5,0.5)).toBe(1.5)
})
it('resolves levels and settings, and rejects a scale outside (0, 1]',()=>{
 expect(surfaceQualityRenderScale('high')).toBe(1)
 expect(surfaceQualityRenderScale('medium')).toBe(0.75)
 expect(surfaceQualityRenderScale('low')).toBe(0.5)
 expect(surfaceQualityRenderScale({})).toBe(1)
 expect(surfaceQualityRenderScale({renderScale:0.6})).toBe(0.6)
 for(const renderScale of [0,-1,1.5,Number.NaN])expect(surfaceQualityRenderScale({renderScale})).toBeNull()
})
function canvasInContainer(scale:number){
 const parent=document.createElement('div')
 parent.style.cssText='box-sizing:content-box;width:100px;height:50px;padding:10px;border:2px solid'
 const outer={width:124,height:74}
 Object.defineProperty(parent,'clientWidth',{value:120})
 Object.defineProperty(parent,'clientHeight',{value:70})
 parent.getBoundingClientRect=()=>new DOMRect(0,0,outer.width*scale,outer.height*scale)
 const canvas=document.createElement('canvas')
 parent.append(canvas)
 document.body.append(parent)
 return canvas
}
it('reads a padded, bordered container by its border box, so only an ancestor scale is countered',()=>{
 const unscaled=canvasInContainer(1)
 counterSurfaceCanvasScale(unscaled).update()
 expect(unscaled.style.transform).toBe('')
 const scaled=canvasInContainer(0.75)
 counterSurfaceCanvasScale(scaled).update()
 const [x,y]=/scale\(([\d.]+), ([\d.]+)\)/.exec(scaled.style.transform)?.slice(1).map(Number)??[]
 expect(x).toBeCloseTo(1/0.75)
 expect(y).toBeCloseTo(1/0.75)
})
