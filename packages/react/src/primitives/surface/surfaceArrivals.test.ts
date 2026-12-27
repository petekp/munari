import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { plane } from './surfaceCompileTestDoubles'
import { canvasOf, clock } from './surfaceLooksTestCanvas'

beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the looks of a card that arrives while the scene changes', () => {
  it('are first built for the environment on screen for a card that arrives while another builds', async () => {
    const { cards, scene, draw, finishBuilds, drawUntilIdle, finishOf, builds } = canvasOf(6)
    draw()
    await finishBuilds()
    draw()
    const before = scene.environment
    scene.environment = new THREE.Texture()
    draw()
    await finishBuilds()
    cards.push(plane(finishOf(6, 0)))
    scene.add(...cards.slice(6))
    expect(draw().starts).toContain(before)
    expect(builds.at(-1)?.view.environment).toBe(before)
    await finishBuilds()
    const arrived = draw()
    expect(arrived.environment).toBe(before)
    expect(arrived.shown[6]).toBe('6 0')
    await finishBuilds()
    const draws = await drawUntilIdle()
    expect(draws.every(({ shown }) => !shown.includes('nothing'))).toBe(true)
    expect(draws.at(-1)?.environment).toBe(scene.environment)
    expect(draws.at(-1)?.showsNew).toEqual(Array(7).fill(true))
  })

  it('finish the build a new card started for the environment on screen when the others are ready first', async () => {
    const { cards, scene, draw, finishBuilds, finishOf } = canvasOf(1)
    draw()
    await finishBuilds()
    draw()
    const before = scene.environment
    scene.environment = new THREE.Texture()
    draw()
    cards.push(plane(finishOf(1, 0)))
    scene.add(...cards.slice(1))
    draw()
    await finishBuilds(1)
    expect(draw().starts).toEqual([])
    await finishBuilds()
    const arrived = draw()
    expect(arrived.environment).toBe(before)
    expect(arrived.shown).toEqual(['0 0', '1 0'])
  })

  it('wait for a presenter already being built for the environment on screen', async () => {
    const { compiler, cards, scene, draw, finishBuilds, drawUntilIdle, finishOf } = canvasOf(1)
    draw()
    await finishBuilds()
    draw()
    const before = scene.environment
    scene.environment = new THREE.Texture()
    draw()
    const arriving = plane(finishOf(1, 0))
    arriving.visible = false
    scene.add(arriving)
    const compilation = compiler.compile(arriving, arriving.material)
    draw()
    await finishBuilds(1)
    for (let turn = 0; turn < 3; turn++) {
      await finishBuilds()
      draw()
    }
    await compilation.ready
    compiler.adopt(arriving, compilation)
    arriving.visible = true
    cards.push(arriving)
    const arrived = draw()
    expect(arrived.environment).toBe(before)
    expect(arrived.shown).toEqual(['0 0', '1 0'])
    await finishBuilds()
    expect((await drawUntilIdle()).at(-1)?.environment).toBe(scene.environment)
  })

  it('wait for a card another camera sees that is being built for the environment on screen', async () => {
    const { cards, scene, draw, finishBuilds, finishOf } = canvasOf(1)
    const elsewhere = new THREE.PerspectiveCamera()
    elsewhere.layers.set(3)
    draw()
    draw(scene, elsewhere)
    await finishBuilds()
    draw()
    const before = scene.environment
    scene.environment = new THREE.Texture()
    draw()
    draw(scene, elsewhere)
    const arriving = plane(finishOf(1, 0))
    arriving.layers.set(3)
    cards.push(arriving)
    scene.add(arriving)
    draw()
    draw(scene, elsewhere)
    await finishBuilds()
    expect(draw().environment).toBe(before)
    expect(draw(scene, elsewhere).shown[1]).toBe('1 0')
  })

  it('show a presenter that arrives while another environment builds in the one on screen', async () => {
    const { compiler, cards, scene, draw, finishBuilds, drawUntilIdle, finishOf, builds } = canvasOf(6)
    draw()
    await finishBuilds()
    draw()
    const before = scene.environment
    scene.environment = new THREE.Texture()
    const arriving = plane(finishOf(6, 0))
    arriving.visible = false
    scene.add(arriving)
    const compilation = compiler.compile(arriving, arriving.material)
    let isBuilt = false
    void compilation.ready.then(() => {
      isBuilt = true
    })
    for (let turn = 0; turn < 4 && !isBuilt; turn++) {
      draw()
      await finishBuilds()
    }
    expect(isBuilt).toBe(true)
    const presenterBuilds = builds.filter(({ shader }) => shader === '6 0')
    expect(presenterBuilds.length).toBeGreaterThan(1)
    expect(presenterBuilds.every(({ view }) => view.environment === before)).toBe(true)
    compiler.adopt(arriving, compilation)
    arriving.visible = true
    cards.push(arriving)
    const arrived = draw()
    expect(arrived.environment).toBe(before)
    expect(arrived.shown[6]).toBe('6 0')
    await finishBuilds()
    const draws = await drawUntilIdle()
    expect(draws.every(({ shown }) => !shown.includes('nothing'))).toBe(true)
    expect(draws.at(-1)?.environment).toBe(scene.environment)
  })

  it('all start at once when a card arrives after a light has left', async () => {
    const { cards, scene, draw, finishBuilds, finishOf } = canvasOf(6)
    const lamp = new THREE.PointLight()
    scene.add(lamp)
    draw()
    await finishBuilds()
    draw()
    scene.remove(lamp)
    expect(draw().starts.length).toBe(1)
    await finishBuilds()
    cards.push(plane(finishOf(6, 0)))
    scene.add(...cards.slice(6))
    expect(draw().starts.length).toBe(6)
    await finishBuilds()
    expect(draw().showsNew).toEqual(Array(7).fill(true))
  })

  it('all start at once when a card arrives after a change has waited a second', async () => {
    const { cards, scene, draw, finishBuilds, finishOf, wait } = canvasOf(6)
    draw()
    await finishBuilds()
    draw()
    scene.environment = new THREE.Texture()
    expect(draw().starts.length).toBe(1)
    wait(1000)
    cards.push(plane(finishOf(6, 0)))
    scene.add(...cards.slice(6))
    expect(draw().starts.length).toBe(6)
    await finishBuilds()
    const arrived = draw()
    expect(arrived.environment).toBe(scene.environment)
    expect(arrived.showsNew).toEqual(Array(7).fill(true))
  })

  it('reach a scene state while cards keep arriving', async () => {
    const { scene, draw, finishBuilds, finishOf } = canvasOf(3)
    draw()
    await finishBuilds()
    draw()
    const after = new THREE.Texture()
    scene.environment = after
    const shown = new Set<THREE.Texture | null>()
    for (let turn = 0; turn < 40; turn++) {
      if (turn % 4 === 0) scene.add(plane(finishOf(10 + turn, 0)))
      shown.add(draw().environment)
      await finishBuilds()
    }
    expect(shown.has(after)).toBe(true)
  })

  it('reach a scene state while a new card is always being built', async () => {
    const { scene, draw, finishBuilds, finishAllButNewest, finishOf } = canvasOf(3)
    draw()
    await finishBuilds()
    draw()
    const after = new THREE.Texture()
    scene.environment = after
    const shown = new Set<THREE.Texture | null>()
    for (let turn = 0; turn < 40; turn++) {
      scene.add(plane(finishOf(10 + turn, 0)))
      shown.add(draw().environment)
      await finishAllButNewest()
    }
    expect(shown.has(after)).toBe(true)
  })

  it('reach a scene state while a new presenter is always being built', async () => {
    const { compiler, scene, draw, finishBuilds, finishAllButNewest, finishOf } = canvasOf(3)
    draw()
    await finishBuilds()
    draw()
    const after = new THREE.Texture()
    scene.environment = after
    const shown = new Set<THREE.Texture | null>()
    const addPresenter = (index: number) => {
      const arriving = plane(finishOf(index, 0))
      arriving.visible = false
      scene.add(arriving)
      const compilation = compiler.compile(arriving, arriving.material)
      void compilation.ready.then(() => {
        compiler.adopt(arriving, compilation)
        arriving.visible = true
      })
    }
    for (let turn = 0; turn < 120; turn++) {
      if (turn % 3 === 0) addPresenter(10 + turn)
      shown.add(draw().environment)
      await finishAllButNewest()
    }
    expect(shown.has(after)).toBe(true)
  })

  it('ask for a draw when the presenter the scene waited for goes away', async () => {
    const { compiler, scene, draw, finishBuilds, finishOf, hasAskedForDraw } = canvasOf(1)
    draw()
    await finishBuilds()
    draw()
    scene.environment = new THREE.Texture()
    draw()
    const arriving = plane(finishOf(1, 0))
    arriving.visible = false
    scene.add(arriving)
    const compilation = compiler.compile(arriving, arriving.material)
    draw()
    await finishBuilds()
    draw()
    expect(draw().asksForDraw).toBe(false)
    scene.remove(arriving)
    compilation.release()
    expect(hasAskedForDraw()).toBe(true)
    expect(draw().environment).toBe(scene.environment)
  })
})
