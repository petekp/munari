// Outer-chrome spike, layer B — the chrome pass drawn in Three beside an
// unchanged content mesh, compared with the page, plus its costs.
// Throwaway: this directory lives only on the outer-chrome-spike branch.
import * as THREE from 'three/webgpu'
import { Discard, Fn, diffuseColor, float, sRGBTransferOETF, uniform, uv, vec2, vec4 } from 'three/tsl'
import { snapdom } from '@zumer/snapdom'
import { applyCornerMask, surfaceRadiusMask } from '../../packages/react/src/lib/surfaceRadius'
import { encodedOutput, premultipliedOutput } from '../../packages/react/src/lib/surfaceOutput'

const CASES: Record<string, { css: string; extent: number; radius: number }> = {
  inset: { css: 'outline: 1px solid #333; outline-offset: -1px;', extent: 0, radius: 0 },
  'round-plain': { css: 'border-radius: 12px;', extent: 0, radius: 12 },
  'outline-solid': { css: 'outline: 1px solid #333;', extent: 1, radius: 0 },
  'outline-offset-round': { css: 'outline: 2px solid #0a64ff; outline-offset: 3px; border-radius: 12px;', extent: 5, radius: 12 },
  'outline-dashed': { css: 'outline: 2px dashed #333; outline-offset: 1px;', extent: 3, radius: 0 },
  'outline-auto': { css: 'outline: auto 1px #0a64ff; outline-offset: 1px; border-radius: 6px;', extent: 6, radius: 6 },
  'shadow-two': { css: 'border-radius: 12px; box-shadow: 0 6px 18px -12px rgba(0,0,0,.45), 0 1px 2px rgba(0,0,0,.2);', extent: 24, radius: 12 },
  'shadow-24': { css: 'border-radius: 16px; box-shadow: 0 0 24px rgba(0,0,0,.35);', extent: 36, radius: 16 },
  both: { css: 'border-radius: 12px; outline: 1px solid #333; box-shadow: 0 8px 20px rgba(0,0,0,.3);', extent: 40, radius: 12 },
}

const params = new URLSearchParams(location.search)
const name = params.get('case') ?? 'both'
const spec = CASES[name]
if (!spec) throw new Error(`unknown case ${name}`)
const engine = params.get('engine') ?? 'native'
const W = Number(params.get('w') ?? '320'), H = Number(params.get('h') ?? '200')
const left = 80, top = 80
const dpr = devicePixelRatio
let pad = Math.ceil(spec.extent)
while (spec.extent > 0 && !Number.isInteger(pad * dpr)) pad++
const PW = W + 2 * pad, PH = H + 2 * pad

function makeCard(): HTMLDivElement {
  const card = document.createElement('div')
  card.className = 'card'
  card.style.cssText = `left:${left}px;top:${top}px;width:${W}px;height:${H}px;${spec.css}`
  card.innerHTML = '<h2>Quarterly report</h2><p>Revenue rose four percent while costs held flat. The board meets on Thursday.</p>'
  return card
}
const card = makeCard()
document.body.append(card)

function px(n: number) { return Math.round(n * dpr) }

// A drawable canvas holding a host around the card, padded or not.
function nativeCanvas(el: HTMLElement, p: number, w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = px(w + 2 * p); canvas.height = px(h + 2 * p)
  canvas.style.cssText = `position:absolute;left:0;top:0;width:${w + 2 * p}px;height:${h + 2 * p}px;visibility:hidden;`
  canvas.setAttribute('content', 'drawable')
  ;(canvas as any).layoutSubtree = true
  const host = document.createElement('div')
  host.style.cssText = `position:relative;box-sizing:content-box;width:${w}px;height:${h}px;padding:${p}px;`
  host.setAttribute('drawable', '')
  host.style.visibility = 'visible'
  el.style.left = '0'; el.style.top = '0'; el.style.position = 'relative'
  host.append(el); canvas.append(host); document.body.append(canvas)
  const ctx = canvas.getContext('2d', { willReadFrequently: false }) as any
  const paint = () => new Promise<number>((resolve, reject) => {
    canvas.onpaint = () => {
      try {
        const t0 = performance.now()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        ctx.drawElementImage(host, 0, 0)
        resolve(performance.now() - t0)
      } catch (e) { reject(e) }
    }
    ;(canvas as any).requestPaint?.()
  })
  return { canvas, host, paint }
}

async function snap(el: HTMLElement, w: number, h: number, invalidate = false): Promise<HTMLCanvasElement> {
  const capture = await snapdom(el, { embedFonts: false, outerShadows: false, reconcile: true, invalidate } as any)
  const image = new Image(); image.src = capture.toRaw(); await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = px(w); canvas.height = px(h)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas
}

function snapHost(el: HTMLElement, p: number, w: number, h: number) {
  const host = document.createElement('div')
  host.style.cssText = `position:absolute;left:${left - p}px;top:${top - p}px;box-sizing:content-box;width:${w}px;height:${h}px;padding:${p}px;`
  el.style.left = `${p}px`; el.style.top = `${p}px`
  host.append(el); document.body.append(host)
  return host
}

function boxBlit(padded: HTMLCanvasElement): HTMLCanvasElement {
  const box = document.createElement('canvas')
  box.width = px(W); box.height = px(H)
  box.getContext('2d')!.drawImage(padded, px(pad), px(pad), box.width, box.height, 0, 0, box.width, box.height)
  return box
}

function pixels(c: HTMLCanvasElement) {
  const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height
  const x = copy.getContext('2d', { willReadFrequently: true })!; x.drawImage(c, 0, 0)
  return x.getImageData(0, 0, c.width, c.height).data
}

// Rounded-box signed distance in device px at a pixel centre, negative inside.
function sdDevice(x: number, y: number) {
  const r = spec.radius * dpr, hw = (W * dpr) / 2, hh = (H * dpr) / 2
  const qx = Math.abs(x + 0.5 - hw) - hw + r, qy = Math.abs(y + 0.5 - hh) - hh + r
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r
}

function texOf(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.premultiplyAlpha = true
  t.generateMipmaps = false
  t.minFilter = THREE.LinearFilter
  t.anisotropy = 8
  return t
}

let renderer: THREE.WebGPURenderer, camera: THREE.OrthographicCamera
let chromeScene: THREE.Scene, contentScene: THREE.Scene, chromeMesh: THREE.Mesh
let paddedCanvas: HTMLCanvasElement, boxCanvas: HTMLCanvasElement, unpaddedCanvas: HTMLCanvasElement
const radii = uniform(new THREE.Vector4(spec.radius, spec.radius, spec.radius, spec.radius))
const size = uniform(new THREE.Vector2(W, H))

// Coverage k = min(1, mask / alpha): applyCornerMask's factor. 'lin' scales the
// linear premultiplied colour by it (the library today); 'enc' scales the
// encoded colour, as the page composites.
function contentMaterial(map: THREE.Texture, space: 'lin' | 'enc' = 'lin') {
  const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map })
  const mask = surfaceRadiusMask(uv(), size, radii)
  m.opacityNode = Fn(() => { Discard(applyCornerMask(diffuseColor, mask).a.lessThan(0.004)); return float(1) })()
  const k = mask.div(diffuseColor.a.max(1e-4)).min(1)
  m.outputNode = space === 'lin' ? premultipliedOutput(applyCornerMask(diffuseColor, mask)) : encodedOutput(vec4((sRGBTransferOETF(diffuseColor.rgb) as any).mul(k), diffuseColor.a.mul(k)))
  m.alphaToCoverage = spec.radius > 0
  m.depthTest = false; m.depthWrite = false
  return m
}

// The chrome pass: the padded raster weighted by one minus the content's
// coverage, so the box keeps the content mesh's pixels.
function chromeMaterial(map: THREE.Texture) {
  const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map, transparent: true })
  const contentUv = uv().mul(uniform(new THREE.Vector2(PW, PH))).sub(uniform(pad)).div(size)
  const mask = surfaceRadiusMask(contentUv, size, radii)
  m.outputNode = premultipliedOutput(diffuseColor.mul(float(1).sub(mask)))
  m.depthTest = false; m.depthWrite = false
  return m
}

// The exact chrome pass, drawn after the content: whatever the content drew
// at a pixel (Xc with alpha Pa·k), the pass adds X so that X over (Xc over B)
// equals the padded raster P over B for every background B.
function chromeExact(map: THREE.Texture, content: 'lin' | 'enc') {
  const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map, transparent: true })
  const contentUv = uv().mul(uniform(new THREE.Vector2(PW, PH))).sub(uniform(pad)).div(size)
  const mask = surfaceRadiusMask(contentUv, size, radii)
  const pa = diffuseColor.a
  const k = mask.div(pa.max(1e-4)).min(1)
  const raw = sRGBTransferOETF(diffuseColor.rgb) as any
  const xc = content === 'enc' ? raw.mul(k) : (sRGBTransferOETF(diffuseColor.rgb.mul(k)) as any)
  const xa = pa.mul(float(1).sub(k)).div(float(1).sub(pa.mul(k)).max(1e-4))
  m.outputNode = encodedOutput(vec4(raw.sub(xc.mul(float(1).sub(xa))).max(0), xa))
  m.depthTest = false; m.depthWrite = false
  return m
}

// The at-rest plane: the padded raster as one premultiplied blend, no mask.
function planeMaterial(map: THREE.Texture) {
  const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff', premultipliedAlpha: true, map, transparent: true })
  m.outputNode = premultipliedOutput(diffuseColor)
  m.depthTest = false; m.depthWrite = false
  return m
}

let planeMat: THREE.MeshBasicNodeMaterial
let encMat: THREE.MeshBasicNodeMaterial, exactLin: THREE.MeshBasicNodeMaterial, exactEnc: THREE.MeshBasicNodeMaterial, linChrome: THREE.MeshBasicNodeMaterial
let contentMesh: THREE.Mesh

async function setup() {
  await document.fonts.ready
  if (engine === 'snapdom') {
    const host = snapHost(card, pad, W, H)
    paddedCanvas = await snap(host, PW, PH)
    unpaddedCanvas = await snap(card, W, H)
    host.style.visibility = 'hidden'
  } else {
    const padded = nativeCanvas(card, pad, W, H)
    await padded.paint()
    paddedCanvas = padded.canvas
    const twin = makeCard(); twin.style.visibility = 'hidden'; document.body.append(twin)
    twin.style.visibility = ''
    const unpadded = nativeCanvas(twin, 0, W, H)
    await unpadded.paint()
    unpaddedCanvas = unpadded.canvas
  }
  boxCanvas = boxBlit(paddedCanvas)
  // Identity: the box cut from the padded raster against an unpadded capture.
  const a = pixels(boxCanvas), b = pixels(unpaddedCanvas)
  const identity = { interior: 0, edge: 0, maxDelta: 0, width: boxCanvas.width, height: boxCanvas.height }
  for (let y = 0; y < boxCanvas.height; y++) for (let x = 0; x < boxCanvas.width; x++) {
    const o = (y * boxCanvas.width + x) * 4
    const d = Math.max(...[0, 1, 2, 3].map((k) => Math.abs(a[o + k] - b[o + k])))
    if (!d) continue
    identity.maxDelta = Math.max(identity.maxDelta, d)
    if (sdDevice(x, y) < -1) identity.interior++; else identity.edge++
  }

  const gl = document.createElement('canvas')
  gl.style.cssText = `position:absolute;left:${left - pad}px;top:${top - pad}px;`
  document.body.append(gl)
  renderer = new THREE.WebGPURenderer({ canvas: gl, antialias: true, alpha: true })
  await renderer.init()
  renderer.setPixelRatio(dpr)
  renderer.setSize(PW, PH)
  renderer.setClearColor(0x000000, 0)
  renderer.autoClear = false
  camera = new THREE.OrthographicCamera(-PW / 2, PW / 2, PH / 2, -PH / 2, -10, 10)
  contentScene = new THREE.Scene(); chromeScene = new THREE.Scene()
  const boxTex = texOf(boxCanvas), padTex = texOf(paddedCanvas)
  contentMat = contentMaterial(boxTex)
  encMat = contentMaterial(boxTex, 'enc')
  linChrome = chromeMaterial(padTex)
  exactLin = chromeExact(padTex, 'lin')
  exactEnc = chromeExact(padTex, 'enc')
  planeMat = planeMaterial(padTex)
  contentMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H), contentMat)
  contentScene.add(contentMesh)
  chromeMesh = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), planeMat)
  chromeScene.add(chromeMesh)
  const p0 = performance.now()
  await renderer.compileAsync(chromeScene, camera)
  const planeCompile = performance.now() - p0
  chromeMesh.material = linChrome
  const c0 = performance.now()
  await renderer.compileAsync(contentScene, camera)
  const contentCompile = performance.now() - c0
  const c1 = performance.now()
  await renderer.compileAsync(chromeScene, camera)
  const chromeCompile = performance.now() - c1
  return { pad, identity, planeCompile, contentCompile, chromeCompile, backend: (renderer.backend as any).isWebGPUBackend ? 'webgpu' : 'webgl' }
}

let contentMat: THREE.MeshBasicNodeMaterial
// variant: content material, A2C, chrome material, order.
const VARIANTS: Record<string, [string, boolean, string | null, 'after' | 'before']> = {
  none: ['lin', true, null, 'after'], noA2C: ['lin', false, null, 'after'], after: ['lin', true, 'lin', 'after'], before: ['lin', true, 'lin', 'before'],
  encNone: ['enc', false, null, 'after'], exact: ['enc', false, 'exactEnc', 'after'], exactA2C: ['enc', true, 'exactEnc', 'after'],
  exactLib: ['lin', true, 'exactLin', 'after'], exactLibNoA2C: ['lin', false, 'exactLin', 'after'],
  exactBlend: ['enc', false, 'exactEnc', 'after'], exactLibBlend: ['lin', false, 'exactLin', 'after'], libBlend: ['lin', false, null, 'after'],
}
function draw(variant: string) {
  if (variant === 'plane') {
    chromeMesh.material = planeMat
    renderer.clear()
    renderer.render(chromeScene, camera)
    return
  }
  const raw = variant.startsWith('raw')
  radii.value.setScalar(raw ? 0 : spec.radius)
  if (raw) variant = variant === 'rawEnc' ? 'encNone' : 'noA2C'
  const [content, a2cWanted, chrome, order] = VARIANTS[variant]!
  const mat = content === 'enc' ? encMat : contentMat
  const a2c = a2cWanted && spec.radius > 0
  if (mat.alphaToCoverage !== a2c) { mat.alphaToCoverage = a2c; mat.needsUpdate = true }
  const blend = variant.endsWith('Blend')
  if (mat.transparent !== blend) { mat.transparent = blend; mat.needsUpdate = true }
  contentMesh.material = mat
  if (chrome) chromeMesh.material = chrome === 'lin' ? linChrome : chrome === 'exactLin' ? exactLin : exactEnc
  renderer.clear()
  if (!chrome) { renderer.render(contentScene, camera); return }
  if (order === 'before') { renderer.render(chromeScene, camera); renderer.render(contentScene, camera) } else { renderer.render(contentScene, camera); renderer.render(chromeScene, camera) }
  return
  renderer.clear()
  if (variant === 'before') { renderer.render(chromeScene, camera); renderer.render(contentScene, camera) }
  else if (variant === 'after') { renderer.render(contentScene, camera); renderer.render(chromeScene, camera) }
  else renderer.render(contentScene, camera)
}

const device = () => (renderer.backend as any).device as GPUDevice
const median = (xs: number[]) => { const s = [...xs].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] }

// Interleaved blocks in one page load (paired A/B).
async function paired(modes: Record<string, () => void | Promise<void>>, blocks = 10, per = 10) {
  const out: Record<string, number[]> = {}
  for (const k of Object.keys(modes)) out[k] = []
  for (let b = 0; b < blocks; b++) for (const [k, run] of Object.entries(modes)) for (let i = 0; i < per; i++) {
    const t0 = performance.now()
    await run()
    await device().queue.onSubmittedWorkDone()
    out[k].push(performance.now() - t0)
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { median: +median(v).toFixed(3), p90: +[...v].sort((p, q) => p - q)[Math.floor(v.length * 0.9)].toFixed(3) }]))
}

async function timing() {
  const dev = device()
  const usage = GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
  const tBox = dev.createTexture({ size: [px(W), px(H)], format: 'rgba8unorm', usage })
  const tPad = dev.createTexture({ size: [px(PW), px(PH)], format: 'rgba8unorm', usage })
  const scratch = document.createElement('canvas'); scratch.width = px(W); scratch.height = px(H)
  const sctx = scratch.getContext('2d')!
  const copy = (source: HTMLCanvasElement, texture: GPUTexture, w: number, h: number, origin?: [number, number]) =>
    dev.queue.copyExternalImageToTexture({ source, origin }, { texture, premultipliedAlpha: true }, [w, h])
  const split = await paired({
    today: () => copy(unpaddedCanvas, tBox, px(W), px(H)),
    origin: () => { copy(paddedCanvas, tBox, px(W), px(H), [px(pad), px(pad)]); copy(paddedCanvas, tPad, px(PW), px(PH)) },
    blit: () => { sctx.clearRect(0, 0, scratch.width, scratch.height); sctx.drawImage(paddedCanvas, px(pad), px(pad), px(W), px(H), 0, 0, px(W), px(H)); copy(scratch, tBox, px(W), px(H)); copy(paddedCanvas, tPad, px(PW), px(PH)) },
  })
  const frame = await paired({ none: () => draw('none'), plane: () => draw('plane'), exactLib: () => draw('exactLib') })
  const upload = await paired({
    today: () => copy(unpaddedCanvas, tBox, px(W), px(H)),
    padOnly: () => copy(paddedCanvas, tPad, px(PW), px(PH)),
  })
  return { split, frame, upload }
}

// Paired capture cost, padded against unpadded, on two twin cards.
async function captureCost() {
  const a = makeCard(), b = makeCard()
  document.body.append(a, b)
  const out: Record<string, number[]> = { padded: [], unpadded: [] }
  if (engine === 'snapdom') {
    const host = snapHost(a, pad, W, H)
    for (let i = 0; i < 12; i++) {
      let t0 = performance.now(); await snap(host, PW, PH, true); out.padded.push(performance.now() - t0)
      t0 = performance.now(); await snap(b, W, H, true); out.unpadded.push(performance.now() - t0)
    }
  } else {
    const p = nativeCanvas(a, pad, W, H), u = nativeCanvas(b, 0, W, H)
    for (let i = 0; i < 40; i++) { out.padded.push(await p.paint()); out.unpadded.push(await u.paint()) }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { median: +median(v.slice(2)).toFixed(3), n: v.length - 2 }]))
}

Object.assign(window, { spike: { pad, setup, draw, timing, captureCost, inkBox: () => ({ x: left - pad, y: top - pad, width: PW, height: PH }), box: { x: left, y: top, width: W, height: H } } })
