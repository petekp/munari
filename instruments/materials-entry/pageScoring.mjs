// materials-entry page scoring — the functions probe:materials-entry runs
// inside the page. installScorer measures each card's page box and the stage
// below the header. For each card and the stage, it counts the pixels in each
// recorded image that differ from the image before it, from the before and
// settled references, from the page-look reference when one is set, and from
// the empty background. logFrameTimes records the
// time of every page frame the screencast clock numbers. Both are serialized into the page, so neither may
// reference anything outside its own body.

export function installScorer(cards, levels) {
  const slots = cards.length ? [...document.querySelectorAll('.gpu-studio-stage [data-gpu-page-slot]')] : []
  if (slots.length !== cards.length) throw new Error(`Expected ${cards.length} page slots on the materials tab, found ${slots.length}`)
  const boxes = slots.map((slot) => slot.getBoundingClientRect())
  const header = document.querySelector('.gpu-studio-topbar')?.getBoundingClientRect()
  if (!header) throw new Error('No gpu-studio header')
  // The stage is everything below the header, where both tabs draw.
  const stage = { left: 0, right: innerWidth, top: header.bottom + 4, bottom: innerHeight }
  // The recording's page clock draws its own changing marks; they are not part of the stage.
  const clockMarks = [...document.querySelectorAll('[data-screencast-clock]')].map((mark) => mark.getBoundingClientRect())
  if (!clockMarks.length) throw new Error('No screencast clock marks to leave out of the stage')
  const inClockMark = (x, y) => clockMarks.some((b) => x >= b.left - 1 && x < b.right + 1 && y >= b.top - 1 && y < b.bottom + 1)
  const references = {}
  const decode = async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(image, 0, 0)
    return { context, pixels: context.getImageData(0, 0, image.width, image.height).data, width: image.width, scale: image.width / innerWidth }
  }
  // Each card's region is its page box minus every other card's box, so overlapping cards are judged apart.
  const owner = (x, y) => {
    let found = -1
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      if (x >= b.left && x < b.right && y >= b.top && y < b.bottom) {
        if (found !== -1) return -1
        found = i
      }
    }
    return found
  }
  const differs = (a, o, b, p) => Math.abs(a[o] - b[p]) > levels || Math.abs(a[o + 1] - b[p + 1]) > levels || Math.abs(a[o + 2] - b[p + 2]) > levels
  const count = (current, reference, width, scale) => {
    const counts = [...cards, 'Stage'].map(() => 0)
    const solid = !reference.length
    for (const [i, box] of [...boxes, stage].entries()) {
      for (let y = Math.ceil(box.top * scale); y < Math.floor(box.bottom * scale); y++) {
        for (let x = Math.ceil(box.left * scale); x < Math.floor(box.right * scale); x++) {
          if (box === stage ? inClockMark(x / scale, y / scale) : owner(x / scale, y / scale) !== i) continue
          const o = (y * width + x) * 4
          if (differs(current, o, solid ? reference.color : reference, solid ? 0 : o)) counts[i]++
        }
      }
    }
    return counts
  }
  window.__entryScorer = {
    async pageFrame(data) {
      const { context, scale } = await decode(data)
      return window.__screencastClock.read(context, scale, scale)
    },
    async reference(name, data) {
      const { pixels, width, scale } = await decode(data)
      references[name] = pixels
      if (name === 'settled') {
        // The page background, read where no tab draws: the stage's bottom-left corner.
        const o = (Math.floor((innerHeight - 8) * scale) * width + Math.floor(8 * scale)) * 4
        references.background = { length: 0, color: [pixels[o], pixels[o + 1], pixels[o + 2]] }
      }
    },
    async score(data) {
      const { pixels, width, scale } = await decode(data)
      const changed = references.previous ? count(pixels, references.previous, width, scale) : [...cards, 'Stage'].map(() => 0)
      references.previous = pixels
      return {
        changed,
        fromSettled: count(pixels, references.settled, width, scale),
        fromBefore: count(pixels, references.before, width, scale),
        fromPage: references.page ? count(pixels, references.page, width, scale) : null,
        offBackground: count(pixels, references.background, width, scale),
      }
    },
  }
}

export function logFrameTimes() {
  window.__entryFrames = []
  const step = (t) => {
    const frame = window.__screencastClock?.current()
    if (frame != null) window.__entryFrames.push({ frame, t })
    if (window.__screencastClock) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
