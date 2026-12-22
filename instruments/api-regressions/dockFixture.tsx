// Docked parts inside a size container, with a font face that arrives once the
// Surface's canvas does.
import {useEffect} from 'react'
import {Surface} from '@petepetrash/munari'

const DOCKED_PARTS=['a','b']
const LATE_FONT_FACE="@font-face{font-family:'Dock face';src:local('Dock face')}"
export function DockInSizeContainer(){
  useEffect(()=>{
    const container=document.getElementById('size-container')!
    const observer=new MutationObserver(()=>{
      if(!container.querySelector('canvas'))return
      observer.disconnect()
      const style=document.createElement('style');style.textContent=LATE_FONT_FACE;document.head.append(style)
    })
    observer.observe(container,{childList:true,subtree:true})
    return()=>observer.disconnect()
  },[])
  return <div id="size-container" style={{position:'absolute',inset:0,overflowY:'auto',containerType:'inline-size'}}><Surface.Root inScene={false}>{DOCKED_PARTS.map(part=><Surface.HTML key={part} part={part} size={[40,40]}><div style={{width:40,height:40}}>{part}</div></Surface.HTML>)}</Surface.Root></div>
}
