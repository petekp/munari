// @vitest-environment happy-dom
// The API proof must hydrate its existing content rather than mount a second copy.
import { Activity, act, createElement, useEffect, useState } from 'react'
import { renderToString } from 'react-dom/server'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Surface } from './Surface'
import { createSurfaceHost, mountSurfaceHost, resetSurfaceHosts } from './surface/surfaceHostRegistry'
import { createSurface, surfaceStoreOf } from './surface/surfaceHandle'
import { useSurfaceRefresh } from './surface/surfaceStoreHooks'

const IDLE_RUNTIME = { invalidate() {}, placeChanged() {}, setBusy() {}, canvas: null, viewport: () => null }

afterEach(() => {
  for (const key of ['layoutSubtree', 'onpaint', 'requestPaint']) {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, key)
  }
  vi.unstubAllGlobals()
  resetSurfaceHosts()
  document.body.innerHTML = ''
})

it('renders native HTML on the server and hydrates one stateful instance',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const documentBefore=document
  let mounts=0
  function Counter(){const[count,setCount]=useState(0);useEffect(()=>{mounts++},[]);return createElement('button',{onClick:()=>setCount(n=>n+1)},`Count ${count}`)}
  // createElement's props overload requires this field even when children are positional.
  // eslint-disable-next-line react/no-children-prop
  const element=(inScene:boolean)=>createElement(Surface,{inScene,children:createElement(Counter)})
  vi.stubGlobal('document',undefined)
  vi.stubGlobal('CanvasRenderingContext2D',undefined)
  const html=renderToString(element(false))
  expect(html).toContain('Count 0')
  vi.stubGlobal('document',documentBefore)
  const container=document.createElement('div');container.innerHTML=html;document.body.append(container)
  const button=container.querySelector('button')
  const errors:unknown[]=[]
  const root=hydrateRoot(container,element(false),{onRecoverableError:error=>errors.push(error)})
  try {
    await act(async()=>{})
    await act(async()=>button?.dispatchEvent(new MouseEvent('click',{bubbles:true})))
    await act(async()=>root.render(element(true)))
    expect(container.querySelector('[data-api-live] button')).toBe(button)
    expect(button?.textContent).toBe('Count 1')
    expect(mounts).toBe(1)
    expect(errors).toEqual([])
  } finally {await act(async()=>root.unmount())}
})

it('keeps content with on-prefixed attributes or inline event handlers eligible',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
 // A capture engine must run here, or the platform reason hides the content reason under test.
 vi.stubGlobal('CanvasRenderingContext2D',class Supported{drawElementImage(){}})
 const descriptor=Object.getOwnPropertyDescriptor(Element.prototype,'moveBefore')
 // Content eligibility is independent of the state-preserving move, checked in Chrome.
 Object.defineProperty(Element.prototype,'moveBefore',{configurable:true,value(this:Element,node:Node,before:Node|null){this.insertBefore(node,before)}})
 const handle=createSurface(),container=document.createElement('div');document.body.append(container)
 const root=createRoot(container)
 // createElement's overload requires each component's declared children prop.
 // eslint-disable-next-line react/no-children-prop
 const render=async(html:string)=>{await act(async()=>root.render(createElement(Surface.Root,{surface:handle,inScene:false,children:createElement(Surface.HTML,{children:createElement('div',{dangerouslySetInnerHTML:{__html:html}})})})))}
 try {
  await render('<div onboarding="started" one="1">Native content</div>')
  expect(surfaceStoreOf(handle).getStatus().reason).toBeNull()
  await render('<button onclick="void 0">Inline handler</button>')
  expect(surfaceStoreOf(handle).getStatus().reason).toBeNull()
  await render('<svg><rect onload="void 0" width="10" height="10"/></svg>')
  expect(surfaceStoreOf(handle).getStatus().reason).toBeNull()
  await render('<iframe></iframe>')
  expect(surfaceStoreOf(handle).getStatus().reason).toBe('unsupported-content')
 }finally{
  await act(async()=>root.unmount());container.remove()
  if(descriptor)Object.defineProperty(Element.prototype,'moveBefore',descriptor)
  else Reflect.deleteProperty(Element.prototype,'moveBefore')
 }
})

it('warns once per page when a Surface asks for the scene and no capture engine can run',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
 vi.stubGlobal('CanvasRenderingContext2D',undefined)
 // The warning is latched per module instance, so a fresh one starts unwarned.
 vi.resetModules()
 const{Surface:Fresh}=await import('./Surface')
 const warn=vi.spyOn(console,'warn').mockImplementation(()=>{})
 const container=document.createElement('div');document.body.append(container)
 const root=createRoot(container)
 // eslint-disable-next-line react/no-children-prop
 const one=(inScene:boolean)=>createElement(Fresh,{inScene,children:'one'})
 try {
  await act(async()=>root.render(createElement('div',null,one(false))))
  expect(warn).not.toHaveBeenCalled()
  await act(async()=>root.render(createElement('div',null,one(true),one(true))))
  expect(warn).toHaveBeenCalledTimes(1)
  expect(warn.mock.calls[0]?.[0]).toContain('enableSnapdomCapture()')
 } finally {await act(async()=>root.unmount());container.remove();warn.mockRestore()}
})

it('removes the placeholder clone and restores the live root as first child across Activity hide/show while captured', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CanvasRenderingContext2D', class Supported { drawElementImage() {} })
  Object.assign(HTMLCanvasElement.prototype, { layoutSubtree: false, onpaint: null, requestPaint() {} })
  const hostMount = mountSurfaceHost(createSurfaceHost())
  hostMount.host.setRuntime(IDLE_RUNTIME)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const render = async (mode: 'visible' | 'hidden', inScene: boolean) => {
    // eslint-disable-next-line react/no-children-prop
    const html = createElement(Surface.HTML, { size: [200, 80], pageClassName: 'page-slot', children: createElement('input', { defaultValue: 'kept' }) })
    // eslint-disable-next-line react/no-children-prop
    const surface = createElement(Surface.Root, { inScene, children: html })
    // eslint-disable-next-line react/no-children-prop
    await act(async () => root.render(createElement(Activity, { mode, children: surface })))
  }
  try {
    await render('visible', true)
    const slot = container.querySelector<HTMLElement>('.page-slot [data-munari-page]')!
    const input = slot.querySelector<HTMLInputElement>('input')!
    await act(async () => {
      input.value = 'edited while focused'
      input.focus()
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    expect(slot.querySelectorAll('[data-munari-snapshot]')).toHaveLength(1)

    await render('hidden', true)
    expect(slot.closest<HTMLElement>('.page-slot')?.style.display).toBe('none')
    await render('visible', false)

    expect(slot.querySelectorAll('[data-munari-snapshot]')).toHaveLength(0)
    expect(slot.firstElementChild?.hasAttribute('data-api-live')).toBe(true)
    expect(slot.querySelector('input')).toBe(input)
    expect(input.value).toBe('edited while focused')
  } finally {
    await act(async () => root.unmount())
    hostMount.release()
    container.remove()
  }
})

it('keeps the hidden page copy through scrolls and unchanged refreshes while captured, updates it in place when content or a field changes, returns to the page while a shadow root cannot be copied, and follows scroll once the page holds again', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CanvasRenderingContext2D', class Supported { drawElementImage() {} })
  Object.assign(HTMLCanvasElement.prototype, { layoutSubtree: false, onpaint: null, requestPaint() {} })
  const hostMount = mountSurfaceHost(createSurfaceHost())
  hostMount.host.setRuntime(IDLE_RUNTIME)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  let refresh = () => {}
  function Sheet() {
    refresh = useSurfaceRefresh()
    return createElement('div', null,
      createElement('input', { defaultValue: 'focus holds the live node' }),
      createElement('canvas', null, createElement('p', { className: 'sheet-fallback' })),
      createElement('div', { className: 'sheet-scroller' }, createElement('p', { className: 'sheet-line' }, 'first line')))
  }
  const flush = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)) })
  Object.defineProperty(document, 'getAnimations', { configurable: true, value: () => [] })
  try {
    const render = async (inScene: boolean) => {
      // eslint-disable-next-line react/no-children-prop
      const html = createElement(Surface.HTML, { size: [200, 80], pageClassName: 'page-slot', children: createElement(Sheet) })
      // eslint-disable-next-line react/no-children-prop
      await act(async () => root.render(createElement(Surface.Root, { inScene, children: html })))
    }
    await render(true)
    const slot = container.querySelector<HTMLElement>('.page-slot [data-munari-page]')
    const live = slot?.querySelector<HTMLElement>('[data-api-live]')
    const input = live?.querySelector<HTMLInputElement>('input')
    const scroller = live?.querySelector<HTMLElement>('.sheet-scroller')
    const line = live?.querySelector<HTMLElement>('.sheet-line')
    if (!slot || !input || !scroller || !line) throw new Error('the Surface did not render its page slot and content')
    await act(async () => {
      input.focus()
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    })
    await flush()
    const placeholder = () => slot.querySelector<HTMLElement>('[data-munari-snapshot]')
    const installed = placeholder()
    expect(installed).not.toBeNull()

    scroller.scrollTop = 120
    scroller.dispatchEvent(new Event('scroll'))
    await flush()
    expect(placeholder()).toBe(installed)
    await act(async () => refresh())
    await flush()
    expect(placeholder()).toBe(installed)

    input.value = 'typed in the scene'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    expect(placeholder()).toBe(installed)
    expect(placeholder()?.querySelector('input')?.value).toBe('typed in the scene')

    line.textContent = 'a longer second line'
    await flush()
    expect(placeholder()).toBe(installed)
    expect(placeholder()?.querySelector('.sheet-line')?.textContent).toBe('a longer second line')

    const late = document.createElement('p')
    scroller.append(late)
    await flush()
    late.attachShadow({ mode: 'open' })
    const words = line.firstChild
    if (words) words.nodeValue = 'changed while refused'
    await flush()
    expect(slot.contains(line)).toBe(true)
    late.remove()
    await flush()
    expect(slot.contains(line)).toBe(false)
    expect(slot.querySelectorAll('[data-munari-snapshot]')).toHaveLength(1)
    expect(placeholder()?.querySelector('.sheet-line')?.textContent).toBe('changed while refused')

    await act(async () => input.blur())
    await render(false)
    const heldScroller = () => [...document.querySelectorAll<HTMLElement>('[data-munari-snapshot] .sheet-scroller')].find((node) => !slot.contains(node))
    expect(heldScroller()).toBeDefined()
    scroller.scrollTop = 200
    scroller.dispatchEvent(new Event('scroll'))
    await flush()
    expect(heldScroller()?.scrollTop).toBe(200)

    const fallback = slot.querySelector('.sheet-fallback')
    if (!fallback) throw new Error('the canvas has no fallback content')
    fallback.attachShadow({ mode: 'closed', clonable: true })
    scroller.dispatchEvent(new Event('scroll'))
    await flush()
    expect(heldScroller()).toBeUndefined()
    fallback.remove()
    await flush()
    expect(heldScroller()?.scrollTop).toBe(200)

    await render(true)
    await act(async () => {
      input.focus()
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    })
    await flush()
    expect(slot.contains(line)).toBe(false)
    line.attachShadow({ mode: 'closed', clonable: true })
    await act(async () => input.blur())
    await render(false)
    expect(slot.contains(line)).toBe(true)
    expect(heldScroller()).toBeUndefined()
    scroller.setAttribute('data-hover', '')
    await flush()
    expect(heldScroller()).toBeUndefined()
  } finally {
    await act(async () => root.unmount())
    hostMount.release()
    container.remove()
    Reflect.deleteProperty(document, 'getAnimations')
  }
})
