import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { plane, sceneWith } from './surfaceCompileTestDoubles'
import { canvasOf, clock, Finish } from './surfaceLooksTestCanvas'

type Draw = ReturnType<ReturnType<typeof canvasOf>['draw']>
const mostStarts = (draws: readonly Draw[]) => Math.max(...draws.map(({ starts }) => starts.length))

beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the looks a draw asks for', () => {
  it('all start building at once while the cards have nothing to show', () => {
    expect(canvasOf(6).draw().starts.length).toBe(6)
  })

  it('start building one per draw once the cards have a look, and show together', async () => {
    const { draw, finishBuilds, drawUntilIdle, changeFinishes } = canvasOf(6)
    draw()
    await finishBuilds()
    draw()
    changeFinishes()
    const draws = await drawUntilIdle()
    expect(mostStarts(draws)).toBe(1)
    expect(draws.reduce((sum, { starts }) => sum + starts.length, 0)).toBe(6)
    expect(new Set(draws.map(({ showsNew }) => showsNew.filter(Boolean).length))).toEqual(new Set([0, 6]))
    expect(draws.at(-1)?.showsNew).toEqual(Array(6).fill(true))
  })

  it('take turns when the scene is lit another way, which shows once every card is built for it', async () => {
    const { cards, scene, draw, finishBuilds, drawUntilIdle } = canvasOf(6)
    draw()
    await finishBuilds()
    draw()
    const before = scene.environment
    const after = new THREE.Texture()
    scene.environment = after
    const draws = await drawUntilIdle()
    expect(mostStarts(draws)).toBe(1)
    expect(draws.flatMap(({ starts }) => starts)).toEqual(cards.map(() => after))
    expect(new Set(draws.map(({ environment }) => environment))).toEqual(new Set([before, after]))
    expect(draws.at(-1)?.environment).toBe(after)
  })

  it('go on building while the scene switches back and forth, each only in the scene it is for', async () => {
    const { scene, draw, finishBuilds, drawUntilIdle } = canvasOf(6)
    draw()
    await finishBuilds()
    draw()
    const before = scene.environment
    const after = new THREE.Texture()
    const draws: Draw[] = []
    for (let turn = 0; turn < 12; turn++) {
      scene.environment = turn % 2 === 0 ? after : before
      draws.push(draw())
      await finishBuilds()
    }
    expect(draws.flatMap(({ starts }) => starts)).toEqual(Array(6).fill(after))
    scene.environment = after
    const settled = await drawUntilIdle()
    expect(settled[0]?.environment).toBe(after)
  })

  it('do not wait for a card that leaves the scene before its turn', async () => {
    const { cards, scene, draw, finishBuilds, drawUntilIdle, changeFinishes } = canvasOf(6)
    draw()
    await finishBuilds()
    draw()
    changeFinishes()
    draw()
    const leaving = cards[4]
    if (!leaving) throw new Error('no fifth card')
    scene.remove(leaving)
    await finishBuilds()
    const draws = await drawUntilIdle()
    expect(draws.flatMap(({ starts }) => starts).length).toBe(4)
    expect(draws.at(-1)?.showsNew).toEqual(Array(6).fill(true))
    expect(draws.at(-2)?.showsNew.filter((_, index) => index !== 4)).toEqual(Array(5).fill(true))
  })

  it('do not wait for a card that leaves the scene while it builds', async () => {
    const { cards, scene, draw, finishBuilds, drawUntilIdle, changeFinishes } = canvasOf(2)
    draw()
    await finishBuilds()
    draw()
    changeFinishes()
    draw()
    const leaving = cards[0]
    if (!leaving) throw new Error('no first card')
    scene.remove(leaving)
    const draws = await drawUntilIdle()
    expect(draws.at(-1)?.showsNew[1]).toBe(true)
  })

  it('follow a card to another scene with the same lighting', async () => {
    const { cards, scene, draw, finishBuilds, changeFinishes } = canvasOf(4)
    draw()
    await finishBuilds()
    draw()
    changeFinishes()
    draw()
    const other = sceneWith(scene.environment, ...cards)
    const draws: Draw[] = []
    for (let turn = 0; turn < 12; turn++) {
      draws.push(draw(other))
      await finishBuilds()
    }
    expect(draws.at(-1)?.showsNew).toEqual(Array(4).fill(true))
  })

  it('build in a draw through a camera that does not see the card', async () => {
    const { cards, builtThrough, draw, scene, finishBuilds, changeFinishes } = canvasOf(6)
    const elsewhere = new THREE.PerspectiveCamera()
    elsewhere.layers.set(3)
    draw()
    await finishBuilds()
    draw()
    changeFinishes()
    const starts: number[] = []
    for (let turn = 0; turn < 6; turn++) {
      starts.push(draw().starts.length + draw(scene, elsewhere).starts.length)
      await finishBuilds()
    }
    expect(starts.reduce((sum, count) => sum + count, 0)).toBe(6)
    expect(builtThrough.every((seenBy) => cards[0]?.layers.test(seenBy.layers))).toBe(true)
    expect(draw().showsNew).toEqual(Array(6).fill(true))
  })

  it('keep every card on screen when two cameras draw a scene whose lighting changes', async () => {
    const { cards, draw, scene, finishBuilds } = canvasOf(6)
    const elsewhere = new THREE.PerspectiveCamera()
    elsewhere.layers.set(3)
    for (const card of cards.slice(3)) card.layers.set(3)
    const drawBoth = () => [draw().shown.slice(0, 3), draw(scene, elsewhere).shown.slice(3)].flat()
    drawBoth()
    await finishBuilds()
    drawBoth()
    scene.environment = new THREE.Texture()
    const blanks: number[] = []
    for (let turn = 0; turn < 12; turn++) {
      blanks.push(drawBoth().filter((shown) => shown === 'nothing').length)
      await finishBuilds()
    }
    expect(blanks).toEqual(Array(12).fill(0))
    expect(draw().environment).toBe(scene.environment)
  })

  it.each(['before', 'after'])('stay on screen when a camera that sees no card draws %s the one that does', async (order) => {
    const { draw, scene, finishBuilds } = canvasOf(4)
    const elsewhere = new THREE.PerspectiveCamera()
    elsewhere.layers.set(3)
    const drawFrame = () => {
      if (order === 'before') draw(scene, elsewhere)
      const { shown } = draw()
      if (order === 'after') draw(scene, elsewhere)
      return shown
    }
    drawFrame()
    await finishBuilds()
    drawFrame()
    scene.environment = new THREE.Texture()
    const shown: string[] = []
    for (let turn = 0; turn < 10; turn++) {
      shown.push(...drawFrame())
      await finishBuilds()
    }
    expect(shown).not.toContain('nothing')
    expect(draw().environment).toBe(scene.environment)
    expect(draw(scene, elsewhere).environment).toBe(scene.environment)
  })

  it('ask for another draw when the camera that sees them finds every look built after one that does not', async () => {
    const { cards, scene, draw, finishBuilds } = canvasOf(1)
    const elsewhere = new THREE.PerspectiveCamera()
    elsewhere.layers.set(3)
    const after = new THREE.Texture()
    const lit = sceneWith(after, ...cards.map((card) => plane(card.material)))
    draw()
    draw(lit)
    await finishBuilds()
    draw(lit)
    draw()
    scene.environment = after
    const first = draw(scene, elsewhere)
    expect(draw().environment).toBe(after)
    expect(first.environment === after || first.asksForDraw).toBe(true)
  })

  it('show the other finish when a switch back finds its shader built', async () => {
    const { draw, setFinishes, finishBuilds } = canvasOf(12)
    draw()
    await finishBuilds()
    draw()
    const shown: string[] = []
    for (let change = 0; change < 20; change++) {
      setFinishes((change + 1) % 2)
      for (let turn = 0; turn < 4; turn++) {
        shown.push(...draw().shown)
        await finishBuilds()
      }
    }
    expect(shown).toContain('0 1')
  })

  it('reach a scene state while one card changes in every draw', async () => {
    const { cards, scene, draw, setFinishes, finishBuilds } = canvasOf(3)
    draw()
    await finishBuilds()
    draw()
    const after = new THREE.Texture()
    scene.environment = after
    const shown = new Set<THREE.Texture | null>()
    for (let turn = 1; turn < 40; turn++) {
      setFinishes(turn, cards.slice(0, 1))
      shown.add(draw().environment)
      await finishBuilds()
    }
    expect(shown.has(after)).toBe(true)
  })

  it('follow a finish that changes in every draw', async () => {
    const { draw, changeFinishes, finishBuilds } = canvasOf(1)
    draw()
    await finishBuilds()
    draw()
    const shown = new Set<string>()
    for (let turn = 0; turn < 60; turn++) {
      changeFinishes()
      shown.add(draw().shown.join())
      await finishBuilds()
    }
    expect(shown.size).toBeGreaterThan(10)
  })

  it('get a turn in every draw, also while new cards build', async () => {
    const { cards, scene, draw, changeFinishes, finishBuilds } = canvasOf(3)
    draw()
    await finishBuilds()
    draw()
    changeFinishes()
    for (let turn = 0; turn < 4; turn++) {
      const arriving = new Finish()
      arriving.shader = `arriving ${turn}`
      scene.add(plane(arriving))
      draw()
      await finishBuilds()
    }
    expect(draw().showsNew).toEqual(cards.map(() => true))
  })

  it('do not wait for a hidden card that was mirrored before its turn', async () => {
    const { cards, draw, changeFinishes, finishBuilds, drawUntilIdle } = canvasOf(4)
    draw()
    await finishBuilds()
    draw()
    changeFinishes()
    draw()
    const hidden = cards[3]
    if (!hidden) throw new Error('no fourth card')
    hidden.visible = false
    hidden.scale.x = -1
    await finishBuilds()
    const draws = await drawUntilIdle()
    expect(draws.flatMap(({ starts }) => starts).length).toBe(2)
    expect(draws.at(-1)?.showsNew.slice(0, 3)).toEqual([true, true, true])
  })

  it('ask for the draw that shows them when the last card they wait for leaves', async () => {
    const { cards, scene, draw, finishBuilds } = canvasOf(2)
    draw()
    await finishBuilds()
    draw()
    const after = new THREE.Texture()
    scene.environment = after
    draw()
    await finishBuilds()
    const leaving = cards[1]
    if (!leaving) throw new Error('no second card')
    scene.remove(leaving)
    const found = draw()
    expect(found.environment === after || found.asksForDraw).toBe(true)
    expect(draw().environment).toBe(after)
  })

  it('keep changing on screen while finishes change faster than they all build', async () => {
    const { draw, wait, finishBuilds, changeFinishes } = canvasOf(26)
    draw()
    await finishBuilds()
    draw()
    wait(1000)
    const shown = new Set<string>()
    let most = 0
    for (let change = 0; change < 10; change++) {
      changeFinishes()
      for (let turn = 0; turn < 20; turn++) {
        const drawn = draw()
        most = Math.max(most, drawn.starts.length)
        shown.add(drawn.shown.join())
        await finishBuilds()
      }
      wait(120)
    }
    expect(shown.size).toBeGreaterThanOrEqual(4)
    expect(most).toBe(1)
  })

  it('reach a scene state while environments change faster than every card builds in turn', async () => {
    const { scene, draw, finishBuilds } = canvasOf(26)
    draw()
    await finishBuilds()
    draw()
    const before = scene.environment
    const next = [new THREE.Texture(), new THREE.Texture()]
    const shown = new Set<THREE.Texture | null>()
    for (let change = 0; change < 8; change++) {
      scene.environment = next[change % 2] ?? null
      for (let turn = 0; turn < 17; turn++) {
        shown.add(draw().environment)
        await finishBuilds()
      }
    }
    expect([...shown].some((environment) => environment !== before)).toBe(true)
  })

  it('are never drawn before they are built, however often a finish changes', async () => {
    const { draw, wait, finishBuilds, changeFinishes } = canvasOf(3)
    draw()
    await finishBuilds()
    draw()
    for (let change = 0; change < 6; change++) {
      changeFinishes()
      expect(draw().showsNew).toEqual([false, false, false])
      wait(100)
    }
    for (let turn = 0; turn < 8; turn++) {
      draw()
      await finishBuilds()
    }
    expect(draw().showsNew).toEqual([true, true, true])
  })
})
