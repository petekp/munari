// Picture frame — a hidden `<iframe>` whose document loads the SVG pictures a
// snapDOM capture is drawn from.
//
// The law: the page's own document loads no capture. Safari keeps the whole
// address of every resource a document loaded until that document goes
// (platform.md #67), and the address of a capture is its whole SVG.
//
// The fault: one Genie copy is an address of 322,642 characters. 1,400 of them
// loaded in the page raised Safari's memory by 452 and 595 MB, and by 28 and
// 54 MB loaded in frames that were replaced (2027-01-01, iOS 27.2 Simulator).
//
// Each picture is an image of the page, adopted into the frame's document
// before it loads. So `instanceof HTMLImageElement` still holds for it, which
// it does not for an image the frame makes. A decoded picture still draws after
// its frame is gone, so a frame waits only for the pictures loading in it, and
// nobody has to report that one was drawn.
//
// Ownership: this module owns the frames and counts what loads in them. Every
// snapDOM source holds the frame while it lives (`snapdom.ts`).

/**
 * How many characters of addresses one frame loads before a new one replaces
 * it. Safari holds about this much text for the page, and the page makes a
 * frame this often: about every 50 Genie copies, the rate of the runs above.
 */
const FRAME_TEXT_LIMIT = 16_000_000

/**
 * The longest a full frame waits for a good moment to be replaced in, in
 * milliseconds. It bounds the text that a page adds to the limit when it is
 * never idle, or when it is hidden and draws no frame.
 */
const IDLE_WAIT_MS = 1000

interface PictureFrame {
  readonly element: HTMLIFrameElement
  readonly document: Document
  text: number
  loading: number
  isReplacing: boolean
}

// The frames sit in a closed shadow root, so replacing one wakes no observer
// of the page and matches no selector in it. The host goes beside `<body>`,
// where a router that replaces the body leaves it.
let host: HTMLElement | null = null
let root: ShadowRoot | null = null
const frames = new Set<PictureFrame>()
let current: PictureFrame | null = null
let holders = 0
/** Whether the browser refused script the frame's document, as it does in a sandboxed page. */
let isRefused = false

function openFrame(): PictureFrame | null {
  if (!host || !root) {
    host = document.createElement('div')
    // Not rendered, so it takes no space or focus and no screen reader sees it.
    host.style.setProperty('display', 'none', 'important')
    root = host.attachShadow({ mode: 'closed' })
  }
  if (!host.isConnected) document.documentElement.append(host)
  const element = document.createElement('iframe')
  root.append(element)
  const opened = element.contentDocument
  if (!opened) {
    isRefused = true
    element.remove()
    current = null
    removeSpentFrames()
    return null
  }
  const frame = { element, document: opened, text: 0, loading: 0, isReplacing: false }
  frames.add(frame)
  return frame
}

function openedFrame(): PictureFrame | null {
  if (isRefused) return null
  // A script that clears the page takes the frame's document with it.
  const isOpen = current !== null && current.element.contentDocument === current.document
  if (!isOpen) current = openFrame()
  return current
}

// Making a frame takes 2 to 4 ms in every browser. A picture that waited for it
// came 4 ms late (2027-01-01), so a full frame serves until the page is idle.
function replaceWhenIdle(full: PictureFrame): void {
  if (full.isReplacing) return
  full.isReplacing = true
  const replace = () => {
    full.isReplacing = false
    if (current !== full || holders === 0) return
    current = openFrame()
    removeSpentFrames()
  }
  if ('requestIdleCallback' in globalThis) {
    requestIdleCallback(replace, { timeout: IDLE_WAIT_MS })
    return
  }
  // Safari has no idle callback. Right after a frame, most of the time to the
  // next one is left. The timer serves a page hidden before that frame.
  requestAnimationFrame(() => setTimeout(replace, 0))
  setTimeout(replace, IDLE_WAIT_MS)
}

function removeSpentFrames(): void {
  for (const frame of frames) {
    const isNext = frame === current && holders > 0
    if (frame.loading > 0 || isNext) continue
    frame.element.remove()
    frames.delete(frame)
    if (frame === current) current = null
  }
  if (frames.size === 0) host?.remove()
}

async function decoded(image: HTMLImageElement, url: string): Promise<HTMLImageElement> {
  image.src = url
  await image.decode()
  return image
}

async function loadIn(frame: PictureFrame, url: string): Promise<HTMLImageElement> {
  const settled = new AbortController()
  frame.text += url.length
  frame.loading++
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      // Chrome never settles a decode whose frame was taken off the page.
      frame.document.defaultView?.addEventListener('pagehide', () => reject(new Error('munari: the picture frame left the page')), { signal: settled.signal })
      decoded(frame.document.adoptNode(new Image()), url).then(resolve, reject)
    })
  } finally {
    settled.abort()
    frame.loading--
    removeSpentFrames()
    if (frame === current && frame.text >= FRAME_TEXT_LIMIT) replaceWhenIdle(frame)
  }
}

/**
 * Loads the SVG at the data URL `url` and resolves with its decoded picture.
 * Where no frame can load it, the page does, and its error is the one thrown.
 */
export async function loadSvgPicture(url: string): Promise<HTMLImageElement> {
  try {
    const frame = openedFrame()
    if (frame) return await loadIn(frame, url)
  } catch {
    // The page tries once more below.
  }
  return decoded(new Image(), url)
}

/** `source`, keeping the frame between pictures until it is disposed. Without a source, a frame goes as soon as nothing loads in it. */
export function withPictureFrame<Source extends { dispose(): void }>(source: Source): Source {
  let isHeld = true
  holders++
  return {
    ...source,
    dispose() {
      source.dispose()
      if (!isHeld) return
      isHeld = false
      holders--
      removeSpentFrames()
    },
  }
}
