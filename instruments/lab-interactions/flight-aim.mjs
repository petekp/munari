// Flight aim — where a Flight card's control is on screen, and which column
// holds a card, for the runners that press and drag cards.

export const centerOf = (page, selector) => page.$eval(selector, (element) => {
  const box = element.getBoundingClientRect()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
})

export const columnOf = (page, id) => page.evaluate((id) => document.querySelector(`.l14-slot .l14-card[data-card="${id}"]`)?.closest('[data-col]')?.dataset.col ?? null, id)
