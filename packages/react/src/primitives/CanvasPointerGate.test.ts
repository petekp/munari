// @vitest-environment happy-dom
// Confirmed contracts of CanvasPointerGate: target-only arming, cold-contact
// claim routing through release, duplicate cold-click suppression, and page-chrome precedence.
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { _roots, context, createRoot as createCanvasRoot, type RootState } from '@react-three/fiber'
import * as THREE from 'three'
import { HOVER_ATTR, PARKED_HOST_ATTRIBUTE, relay, trackPointerPlace } from '@munari/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CanvasPointerGate } from './CanvasPointerGate'
import { canvasTakesPointer, hitAreaBounds } from './hitAreaTestReading'
import { registerOutline } from './surface/surfaceHitOutlines'
import { holdSurfaceTouch } from './surface/surfaceTouchAction'
import { CANVAS_KEPT_FOR_TAP_MS } from './tapWait'

const mounted: Array<{ root: Root; container: HTMLElement; canvas: HTMLCanvasElement }> = []
const realElementFromPoint = document.elementFromPoint

afterEach(() => {
  document.elementFromPoint = realElementFromPoint
  vi.unstubAllGlobals()
  for (const item of mounted.splice(0)) {
    flushSync(() => item.root.unmount())
    item.container.remove()
    _roots.delete(item.canvas)
  }
  document.body.innerHTML = ''
})

function mountGate(options: { topmost?: () => Element | null } = {}) {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200)
  Object.defineProperties(canvas, { offsetWidth: { value: 200 }, offsetHeight: { value: 200 } })
  document.body.append(canvas)

  createCanvasRoot(canvas)
  const store = _roots.get(canvas)?.store
  if (!store) throw new Error('R3F store was not created')

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.set(0, 0, 5)
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()

  // Centered unit plane at z=0 spans roughly (78..122, 78..122) in a 200x200 viewport.
  const targetMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  scene.add(targetMesh)

  const leftEvents: Event[] = []
  const renderer = { domElement: canvas }
  store.setState({
    // SAFETY: CanvasPointerGate reads only gl.domElement from the renderer state.
    gl: renderer as RootState['gl'],
    camera,
    scene,
    events: {
      priority: 1,
      enabled: true,
      compute: () => {},
      connected: canvas,
      handlers: {
        onClick: () => {},
        onContextMenu: () => {},
        onDoubleClick: () => {},
        onWheel: () => {},
        onPointerDown: () => {},
        onPointerUp: () => {},
        onPointerLeave: (event: Event) => {
          leftEvents.push(event)
        },
        onPointerMove: () => {},
        onPointerCancel: () => {},
        onLostPointerCapture: () => {},
      },
    },
  })

  document.elementFromPoint = options.topmost ?? (() => canvas)

  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted.push({ root, container, canvas })

  const render = (mountedGate: boolean) => {
    flushSync(() =>
      root.render(
        createElement(
          context.Provider,
          { value: store },
          mountedGate ? createElement(CanvasPointerGate, { isTarget: (obj) => obj === targetMesh }) : null,
        ),
      ),
    )
  }
  render(true)

  return { canvas, targetMesh, leftEvents, render }
}

describe('CanvasPointerGate', () => {
  it('arms pointerEvents over target geometry and clears solid state and cursor off target', () => {
    const { canvas } = mountGate()

    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 100, pointerId: 1 }))
    expect(canvasTakesPointer(canvas)).toBe(true)

    canvas.style.cursor = 'pointer'
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 5, clientY: 5, pointerId: 1 }))
    expect(canvasTakesPointer(canvas)).toBe(false)
    expect(canvas.style.cursor).toBe('')
  })

  it('takes the pointer only where the card is while a mouse rests on it, and everywhere while the mouse holds it', () => {
    const { canvas, targetMesh } = mountGate()
    registerOutline(targetMesh, { hears: () => true, riding: () => false, pointerEvents: () => 'geometry', radii: () => [0, 0, 0, 0], size: () => [100, 100] })
    const point = { bubbles: true, clientX: 100, clientY: 100, pointerId: 1, pointerType: 'mouse' }
    document.body.dispatchEvent(new PointerEvent('pointermove', point))
    expect(hitAreaBounds(canvas)).toEqual([57, 57, 143, 143])
    document.body.dispatchEvent(new PointerEvent('pointerdown', { ...point, buttons: 1 }))
    expect(hitAreaBounds(canvas)).toBe('whole')
  })

  it.each(['mouse', 'pen'])('delivers the first %s move exactly once even when pointerover already armed the canvas', pointerType => {
    const { canvas } = mountGate()
    const moves: string[] = []
    const listen = (event: PointerEvent) => moves.push(
      [event.target === canvas ? 'canvas' : 'page', event.pointerType, event.pointerId, event.clientX].join(' '),
    )
    const point = { bubbles: true, pointerType, pointerId: 2, clientX: 100, clientY: 100, button: -1 }
    document.addEventListener('pointermove', listen)
    try {
      document.body.dispatchEvent(new PointerEvent('pointerover', point))
      expect(moves).toEqual([])
      document.body.dispatchEvent(new PointerEvent('pointermove', point))
      canvas.dispatchEvent(new PointerEvent('pointermove', { ...point, clientX: 101 }))
      document.body.dispatchEvent(new PointerEvent('pointermove', { ...point, clientX: 5 }))
      expect(moves).toEqual([`canvas ${pointerType} 2 100`, `canvas ${pointerType} 2 101`, `page ${pointerType} 2 5`])
    } finally {
      document.removeEventListener('pointermove', listen)
    }
  })

  it('sends a move aimed below two transparent canvases to the front Surface once', () => {
    const rear = mountGate().canvas
    const front = mountGate().canvas
    const moves: string[] = []
    rear.addEventListener('pointermove', () => moves.push('rear'))
    front.addEventListener('pointermove', () => moves.push('front'))
    document.elementFromPoint = () => [front, rear].find(canvas => canvasTakesPointer(canvas) || canvas.style.pointerEvents === 'auto') ?? document.body
    const hover = (at: number) => new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: at, clientY: at, button: -1 })
    document.body.dispatchEvent(hover(5))
    document.body.dispatchEvent(hover(100))
    expect(moves).toEqual(['front'])
  })

  it('keeps the hover for a press on hovered content that stands over the canvas, and ends it for a press elsewhere', () => {
    const { leftEvents } = mountGate({ topmost: () => document.body })
    const host = document.createElement('div')
    host.setAttribute(PARKED_HOST_ATTRIBUTE, '')
    const field = document.createElement('input')
    field.setAttribute(HOVER_ATTR, '')
    host.append(field)
    document.body.append(host)
    const press = (target: Element) => target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', clientX: 100, clientY: 100, buttons: 1 }))
    press(field)
    expect(leftEvents).toHaveLength(0)
    press(document.body)
    expect(leftEvents).toHaveLength(1)
  })

  it('leaves a page drag, a captured move and a touch with their original target', () => {
    const { canvas } = mountGate()
    const heard: string[] = []
    const page = document.createElement('button')
    document.body.append(page)
    canvas.addEventListener('pointermove', () => heard.push('canvas'))
    page.addEventListener('pointermove', event => heard.push(event.pointerType))
    const point = { bubbles: true, pointerType: 'mouse', clientX: 100, clientY: 100 }
    page.dispatchEvent(new PointerEvent('pointermove', { ...point, buttons: 1 }))
    page.dispatchEvent(new PointerEvent('pointermove', { ...point, pointerType: 'touch' }))
    page.hasPointerCapture = id => id === 3
    page.dispatchEvent(new PointerEvent('pointermove', { ...point, pointerId: 3 }))
    expect(heard).toEqual(['mouse', 'touch', 'mouse'])
  })

  it('routes cold pointerdown through off-canvas release and suppresses the duplicate cold click', async () => {
    const { canvas } = mountGate()
    const seen: string[] = []
    for (const type of ['pointerdown', 'pointermove', 'pointerup'] as const) {
      canvas.addEventListener(type, (event) => {
        if (event instanceof PointerEvent) seen.push(`${event.type}:${event.clientX}`)
      })
    }

    const pageTarget = document.createElement('div')
    document.body.append(pageTarget)

    pageTarget.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100, clientY: 100, buttons: 1, pointerId: 7 }),
    )
    expect(seen).toEqual(['pointerdown:100'])
    expect(canvasTakesPointer(canvas)).toBe(true)

    // Drag moves off the mesh and releases outside the canvas; claim delivers both to R3F.
    pageTarget.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: 300, clientY: 300, buttons: 1, pointerId: 7 }),
    )
    pageTarget.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: 300, clientY: 300, buttons: 0, pointerId: 7 }),
    )
    expect(seen).toEqual(['pointerdown:100', 'pointermove:300', 'pointerup:300'])

    await Promise.resolve()
    expect(canvasTakesPointer(canvas)).toBe(false)

    let pageClicks = 0
    pageTarget.addEventListener('click', () => pageClicks++)
    const click = () => pageTarget.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, clientX: 300, clientY: 300, detail: 1, pointerId: 7 }))
    click()
    expect(pageClicks).toBe(0)
    click()
    expect(pageClicks).toBe(1)
  })

  it('holds back the click of a long press and passes the next click at that place', () => {
    mountGate()
    const page = document.createElement('button')
    document.body.append(page)
    const clicked: string[] = []
    page.addEventListener('click', ({ detail }) => clicked.push(detail === 0 ? 'key' : 'hand'))
    const send = (type: string, detail = 0) =>
      page.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 100, pointerId: 1, detail }))
    const now = vi.spyOn(performance, 'now')
    try {
      send('pointerdown')
      now.mockReturnValue(performance.now() + 5000)
      send('pointerup')
      send('click', 0)
      send('click', 1)
      expect(clicked).toEqual(['key'])

      send('pointerdown')
      send('pointercancel')
      document.elementFromPoint = () => page
      send('pointerdown')
      send('pointerup')
      send('click', 1)
      expect(clicked).toEqual(['key', 'hand'])
    } finally {
      now.mockRestore()
    }
  })

  it('delivers the click a Surface relays to its content beside the press the gate took', () => {
    mountGate()
    const page = document.createElement('div')
    const control = document.createElement('button')
    document.body.append(page, control)
    const clicked: string[] = []
    page.addEventListener('click', () => clicked.push('page'))
    control.addEventListener('click', () => clicked.push('control'))
    const point = { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }
    for (const type of ['pointerdown', 'pointerup']) page.dispatchEvent(new PointerEvent(type, { ...point, pointerId: 7 }))
    relay(control, new MouseEvent('click', { ...point, detail: 1 }))
    page.dispatchEvent(new PointerEvent('click', { ...point, pointerId: 7, detail: 1 }))
    expect(clicked).toEqual(['control'])
  })

  describe('after a touch on a target lifts', () => {
    const trusted = <T extends Event>(event: T): T => {
      Object.defineProperty(event, 'isTrusted', { value: true })
      return event
    }
    const scroll = () => document.dispatchEvent(trusted(new Event('scroll')))
    const touch = (type: string, clientX = 100) => {
      document.body.dispatchEvent(trusted(new PointerEvent(type, {
        bubbles: true, cancelable: true, clientX, clientY: 100, buttons: type === 'pointerup' ? 0 : 1, pointerId: 7, pointerType: 'touch', isPrimary: true,
      })))
    }
    let stopPlace: () => void
    beforeEach(() => { stopPlace = trackPointerPlace() })
    afterEach(() => stopPlace())

    it('keeps the canvas touchable until the click of a tap that landed during a scroll', async () => {
      const { canvas } = mountGate()
      scroll()
      touch('pointerdown')
      touch('pointerup')
      await Promise.resolve()
      expect(canvasTakesPointer(canvas)).toBe(true)

      canvas.dispatchEvent(trusted(new PointerEvent('click', { bubbles: true, cancelable: true, clientX: 100, clientY: 100, detail: 1 })))
      expect(canvasTakesPointer(canvas)).toBe(false)
    })

    it('clears the canvas when no click comes', async () => {
      vi.useFakeTimers()
      try {
        const { canvas } = mountGate()
        scroll()
        touch('pointerdown')
        touch('pointerup')
        await Promise.resolve()
        vi.advanceTimersByTime(CANVAS_KEPT_FOR_TAP_MS)
        expect(canvasTakesPointer(canvas)).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    it('clears the canvas at once when nothing scrolled', async () => {
      const { canvas } = mountGate()
      touch('pointerdown')
      touch('pointerup')
      await Promise.resolve()
      expect(canvasTakesPointer(canvas)).toBe(false)
    })

    it('clears the canvas at once after a press a script sends', async () => {
      const { canvas } = mountGate()
      scroll()
      touch('pointerdown')
      touch('pointercancel')
      await Promise.resolve()
      for (const type of ['pointerdown', 'pointerup']) {
        document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 100, isPrimary: true, pointerId: 8, pointerType: 'touch' }))
      }
      await Promise.resolve()
      expect(canvasTakesPointer(canvas)).toBe(false)
    })

    it('clears the canvas at once when the finger slid', async () => {
      const { canvas } = mountGate()
      scroll()
      touch('pointerdown')
      touch('pointermove', 118)
      touch('pointerup')
      await Promise.resolve()
      expect(canvasTakesPointer(canvas)).toBe(false)
    })
  })

  it('gives the canvas a cold press at the time the hand made it', () => {
    const { canvas } = mountGate()
    const times: number[] = []
    canvas.addEventListener('pointerdown', (event) => times.push(event.timeStamp))
    const press = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100, clientY: 100, buttons: 1, pointerId: 7 })
    Object.defineProperty(press, 'timeStamp', { value: 22 })
    vi.stubGlobal('event', press)
    document.body.dispatchEvent(press)
    expect(times).toEqual([22])
  })

  it('yields moves and cold presses to page chrome painted above the canvas', () => {
    const overlay = document.createElement('button')
    document.body.append(overlay)
    const { canvas } = mountGate({ topmost: () => overlay })
    let routedDowns = 0
    canvas.addEventListener('pointerdown', () => routedDowns++)
    const moves: string[] = []
    overlay.addEventListener('pointermove', () => moves.push('overlay'))
    canvas.addEventListener('pointermove', () => moves.push('canvas'))
    overlay.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 100, pointerType: 'mouse' }))
    expect(moves).toEqual(['overlay'])

    overlay.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100, clientY: 100, buttons: 1, pointerId: 3 }),
    )
    expect(routedDowns).toBe(0)
  })

  it.each([
    ['gives the page back once the context menu took the release of a press', false, false, ['pointerdown', 'pointercancel']],
    ['keeps a right-button drag when the page prevents the context menu', true, true, ['pointerdown', 'pointermove']],
  ])('%s', (_, isPrevented, takesPointer, expected) => {
    const { canvas } = mountGate()
    const seen: string[] = []
    for (const type of ['pointerdown', 'pointermove', 'pointercancel']) canvas.addEventListener(type, () => seen.push(type))
    canvas.addEventListener('contextmenu', (event) => { if (isPrevented) event.preventDefault() })
    const send = (target: Element, event: MouseEvent) => {
      Object.defineProperty(event, 'isTrusted', { value: true })
      target.dispatchEvent(event)
    }
    const point = (type: string, buttons: number, at: number) =>
      new PointerEvent(type, { bubbles: true, cancelable: true, clientX: at, clientY: at, button: type === 'pointerdown' ? 2 : -1, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true })

    send(document.body, point('pointerdown', 2, 100))
    send(canvas, new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, buttons: 2 }))
    send(document.body, point('pointermove', isPrevented ? 2 : 0, 5))
    expect(canvasTakesPointer(canvas)).toBe(takesPointer)
    expect(seen).toEqual(expected)
  })

  it('applies a pressed Surface\'s touch-action to a touch that landed on the page beneath the canvas', async () => {
    vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))
    const { canvas, render } = mountGate()
    const page = document.createElement('p')
    document.body.append(page)
    const content = document.createElement('div')
    content.style.touchAction = 'none'
    document.body.append(content)
    const hold = holdSurfaceTouch(canvas, { content: () => content, isRelayed: () => true, cover: () => ({ left: 0, top: 0, right: 200, bottom: 200 }) })
    const nextFrame = () => new Promise(requestAnimationFrame)
    await nextFrame()
    const touch = (type: string, clientY: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      const finger = { identifier: 1, clientX: 100, clientY }
      Object.defineProperty(event, 'touches', { value: [finger] })
      Object.defineProperty(event, 'changedTouches', { value: [finger] })
      page.dispatchEvent(event)
      return event.defaultPrevented
    }
    const swipe = () => {
      hold.press(1, 0, 100, 100)
      touch('touchstart', 100)
      const cancelled = touch('touchmove', 140)
      hold.release(1)
      touch('touchend', 140)
      return cancelled
    }
    expect(swipe()).toBe(true)
    render(false)
    expect(swipe()).toBe(false)
    hold.dispose()
  })

  it('restores gl.domElement pointerEvents when unmounted so pointerMode="scene" receives input again', () => {
    const { canvas, render } = mountGate()

    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 5, clientY: 5, pointerId: 1 }))
    expect(canvas.style.pointerEvents).toBe('none')

    render(false)
    expect(canvas.style.pointerEvents).toBe('')
  })
})
