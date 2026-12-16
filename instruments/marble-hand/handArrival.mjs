// The marble-hand arrival order — whether the sculpture drew with its own
// look before the page handed the cursor to it, for the gate.
//
// The law: `data-live` (and with it `cursor: none`) appears only after the
// sculpture's first draw with its own material. While the renderer builds
// the hand's pipelines it draws a stand-in, or nothing, in the material's
// place. On 2026-12-15 the gate's cold-load clause held the model request,
// so no mesh existed and the clause passed with the drawn signal deleted:
// the cursor then hid at the mesh's mount, frames before it could draw.

// Call before releasing the held model request.
export function watchHandArrival(page) {
  return page.evaluate(() => {
    const app = document.querySelector('.mh-app')
    const order = { drewAt: null, liveAt: null, drewBeforeLive: null }
    window.__marbleHandArrival = order
    const live = new MutationObserver(() => {
      if (!app.hasAttribute('data-live')) return
      order.liveAt = performance.now()
      order.drewBeforeLive = order.drewAt !== null
      live.disconnect()
    })
    live.observe(app, { attributes: true, attributeFilter: ['data-live'] })
    // The compiler swaps a held mesh's material only for the length of a
    // render, so between frames `material` is the sculpture's own.
    const watch = () => {
      const hand = window.__r3f?.scene.getObjectByName('marble-hand-sculpture')
      if (hand && !hand.userData.arrivalWatched) {
        hand.userData.arrivalWatched = true
        const after = hand.onAfterRender
        hand.onAfterRender = function (renderer, scene, camera, geometry, material, group) {
          if (order.drewAt === null && material === hand.userData.ownMaterial) order.drewAt = performance.now()
          return after.call(this, renderer, scene, camera, geometry, material, group)
        }
      }
      if (hand) hand.userData.ownMaterial = hand.material
      if (order.liveAt === null) requestAnimationFrame(watch)
    }
    requestAnimationFrame(watch)
  })
}

export async function requireHandDrewBeforeLive(page) {
  const order = await page.evaluate(() => window.__marbleHandArrival)
  if (order?.drewBeforeLive !== true) {
    throw new Error(`the cursor handed over before the sculpture's first draw: ${JSON.stringify(order)}`)
  }
}
