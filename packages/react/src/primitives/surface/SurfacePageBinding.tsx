// Page binding — the page slot of a Surface.HTML, measured and held.
//
// The law: the slot's size is read in the block's own px, never from its
// rect, and the page copy is hidden, inert and out of the accessibility
// tree exactly while the scene holds it (store.pagePresents()). The
// Surface's element around the slot and the dock has its box hidden then.
//
// Ownership: Surface.HTML renders this inside its part; the part owns the
// size it reports, and the store owns the hold.

import { use, useEffect, useLayoutEffect, useRef } from 'react'
import { setSurfaceHeld } from '@munari/core'
import type { SurfaceStore } from './surfaceHandleTypes'
import { SurfacePartContext, SurfaceRootContext } from './surfaceContext'
import { joinPageCards } from '../../lib/pageCards'
import { partCovers } from './surfacePadDraw'
import { boxInHostSpace, markerSpace } from './surfaceHostSpace'
import { usePageSlotDeviceGrid } from './surfacePageSlotDeviceGrid'

type HoldRef={current:(()=>void)|null}

/**
 * Runs `move`, which takes the live content out of the page slot or returns
 * it, at each hold change, ordered around the page holds as /gpu orders them
 * (syncSurfaceDomHold): the holds release before the content returns and
 * apply after it leaves. A field returned into the slot under the held
 * Surface element read its selection as [0, 0] from then on
 * (probe:api-regressions focus, M2, Chrome 159, 2026-12-13), and a hold
 * applied while focus is still in the slot blurs it (pageHold.ts).
 */
export function usePageHoldOrder(store:SurfaceStore,move:{readonly current:()=>void}):HoldRef {
  const hold=useRef<(()=>void)|null>(null)
  useLayoutEffect(()=>store.subscribeHold(()=>{
    const held=!store.pagePresents()
    if(!held)hold.current?.()
    move.current()
    if(held)hold.current?.()
  }),[store,move])
  return hold
}

export function PageBinding({holdRef,page,box,marker,layout,inScene,pageContent}:{holdRef:HoldRef;page:HTMLElement;box:HTMLElement|null;marker:HTMLElement;pageContent:()=>HTMLElement|null;layout:'preserve'|'reflow';inScene:boolean}) {
  const root=use(SurfaceRootContext)!
  const part=use(SurfacePartContext)!
  const last=useRef<readonly[number,number]|null>(null)
  const setPageRoot=part.setPageRoot,setMeasuredSize=part.setMeasuredSize
  useLayoutEffect(()=>{setPageRoot(page);return()=>setPageRoot(null)},[page,setPageRoot])
  usePageSlotDeviceGrid(page)
  useLayoutEffect(()=>{
    // The slot's size in the block's own px, never its rect: a turned block
    // inflates every rect it reports, and a Surface sized from one would ask
    // for a texture bigger than the content it is drawing.
    const read=()=>{const space=markerSpace(marker);const box=space&&boxInHostSpace(pageContent() ?? page, space);if(!box)return;const w=box.width,h=box.height;if(last.current?.[0]!==w||last.current[1]!==h){last.current=[w,h];setMeasuredSize([w,h])}root.host?.invalidate()}
    read();const observer=new ResizeObserver(read);observer.observe(page)
    let measured:HTMLElement|null=null
    const watch=()=>{const next=pageContent();if(next!==measured){if(measured)observer.unobserve(measured);measured=next;if(measured)observer.observe(measured)}read()}
    watch();const mutations=new MutationObserver(watch);mutations.observe(page,{subtree:true,childList:true})
    const subscriptions = new AbortController()
    window.addEventListener('scroll',read,{capture:true,passive:true,signal:subscriptions.signal});window.addEventListener('resize',read,{passive:true,signal:subscriptions.signal})
    return()=>{observer.disconnect();mutations.disconnect();subscriptions.abort()}
  },[page,marker,setMeasuredSize,root.host,pageContent])
  // The hold lives exactly as long as this binding and its store. A
  // binding that unmounted while held, as one does when its Surface switches
  // handles in the scene, left its page hidden after the new store handed it
  // back, and a field focused through the switch lost focus on its return
  // (probe:api-regressions focus, M2, 2026-12-13).
  const store=root.store,host=root.host,partId=part.id
  useLayoutEffect(()=>joinPageCards({element:page,owner:store,canvas:()=>host?.runtime?.canvas??null,covers:glowOrder=>partCovers(store,partId,glowOrder)}),[page,store,host,partId])
  useLayoutEffect(()=>()=>setSurfaceHeld(page,box,store,false),[page,box,store])
  useEffect(()=>{
    const apply=()=>{
      const held=!store.pagePresents(),reflow=layout==='reflow'&&inScene
      setSurfaceHeld(page,box,store,held,{hideLayout:reflow})
    }
    apply();holdRef.current=apply
    return()=>{if(holdRef.current===apply)holdRef.current=null}
  },[page,box,store,layout,inScene,holdRef])
  return null
}
