// Outer-chrome spike: does the snapDOM engine drop an outline drawn by the
// element that is itself the capture root? Captures through the core source
// (createDomTextureSource with an HTMLElement, the adopted path that
// SceneSurface.HTML element= and elementCapture use), once per engine.
// Throwaway: lives only on the outer-chrome-spike branch.
import { createDomTextureSource, setCaptureEngine } from '../../packages/core/src/index.ts'
import { snapdomCaptureEngine } from '../../packages/react/src/snapdom.ts'

const params = new URLSearchParams(location.search)
const engine = params.get('engine') === 'snapdom' ? 'snapdom' : 'native'
if (engine === 'snapdom') setCaptureEngine(snapdomCaptureEngine)

const W = 200, H = 120
const base = `box-sizing:border-box;width:${W}px;height:${H}px;background:#f6f3ea;color:#111;font:14px sans-serif;padding:12px;`
const CASES: Record<string, () => HTMLElement> = {
  'root-inset-1': () => el(base + 'outline:1px solid #000;outline-offset:-1px;'),
  'root-inset-3': () => el(base + 'outline:3px solid #c00;outline-offset:-3px;'),
  'root-border': () => el(base + 'border:3px solid #c00;'),
  'root-inset-shadow': () => el(base + 'box-shadow:inset 0 0 0 3px #c00;'),
  'root-outline-outset': () => el(base + 'outline:3px solid #c00;'),
  'root-outer-shadow': () => el(base + 'box-shadow:0 4px 12px 2px rgba(0,0,0,.6);'),
  'root-both-shadows': () => el(base + 'box-shadow:0 4px 12px rgba(0,0,0,.6), inset 0 0 0 2px #06c;'),
  'root-outline-auto': () => el(base + 'outline:auto;outline-offset:-4px;'),
  'root-dashed-inset': () => el(base + 'outline:2px dashed #06c;outline-offset:-2px;'),
  'child-inset-3': () => {
    const root = el(`width:${W}px;height:${H}px;`)
    root.innerHTML = ''
    root.append(el(base + 'outline:3px solid #c00;outline-offset:-3px;'))
    return root
  },
}
function el(css: string) {
  const d = document.createElement('div')
  d.style.cssText = css
  d.textContent = 'Inset outline'
  return d
}

const toggled = document.createElement('style')
toggled.textContent = '[data-ring] { outline: 3px solid #0a0; outline-offset: -3px; }'
document.head.append(toggled)

async function capture(name: string, toggle = false) {
  const content = CASES[name]!()
  const source = createDomTextureSource(content, W, H, { label: 'root-outline' })
  const t0 = performance.now()
  while (!source.painted()) {
    if (performance.now() - t0 > 15000) throw new Error(`no paint: engine ${engine} count ${source.paintCount()} connected ${content.isConnected} canvas ${source.canvas.isConnected} ${source.canvas.width}x${source.canvas.height}`)
    await new Promise((r) => setTimeout(r, 25))
  }
  let last = -1, since = performance.now()
  for (;;) {
    const n = source.paintCount()
    if (n !== last) { last = n; since = performance.now() } else if (performance.now() - since > 400) break
    await new Promise((r) => setTimeout(r, 50))
  }
  if (toggle) {
    content.setAttribute('data-ring', '')
    const before = source.paintCount(), t1 = performance.now()
    while (source.paintCount() === before && performance.now() - t1 < 5000) await new Promise((r) => setTimeout(r, 25))
    let l2 = -1, s2 = performance.now()
    for (;;) {
      const n = source.paintCount()
      if (n !== l2) { l2 = n; s2 = performance.now() } else if (performance.now() - s2 > 400) break
      await new Promise((r) => setTimeout(r, 50))
    }
  }
  const url = source.canvas.toDataURL('image/png')
  const size = [source.canvas.width, source.canvas.height]
  source.dispose()
  return { url, size }
}

Object.assign(window, { rootOutline: { engine, cases: Object.keys(CASES), capture } })
