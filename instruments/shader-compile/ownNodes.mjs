// The node recorder — a Vite plugin that tells the shader gate which files
// created the nodes of each shader three builds.
//
// three keeps a node's creating stack only when `Node.captureStackTrace` is
// on, and only file names survive its filter. Turning it on for every node
// made the Crystal step take 11 s instead of 1.6 s (2026-12-02, m2), so it is
// off while three itself builds.
//
// run.mjs serves the lab through this plugin and matches the recorded code
// against what the browser compiled.

// Records, for every shader three builds, the code it generated and the
// files whose code created its nodes. three's own `Node.captureStackTrace`
// gives each node the stack it was created on. Every lab and library import
// of `three/webgpu` and `three/tsl` resolves to a module that turns that on
// first, so it holds for nodes created at module scope too. A node created
// by library code that a scene called keeps the scene's frame; one a library
// component creates on its own does not.
const OWN_NODES = '\0shader-compile-own-nodes'
const OWN_ENTRY = '\0shader-compile-entry:'
export const ownNodes = {
  name: 'shader-compile-own-nodes',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === OWN_NODES) return OWN_NODES
    if (source !== 'three/webgpu' && source !== 'three/tsl') return
    if (!importer || importer.startsWith('\0') || importer.includes('/node_modules/')) return
    return OWN_ENTRY + source
  },
  load(id) {
    if (id.startsWith(OWN_ENTRY)) {
      const entry = id.slice(OWN_ENTRY.length)
      return `import '${OWN_NODES}'\nexport * from '${entry}'\n`
    }
    if (id !== OWN_NODES) return
    return `import { Node, WGSLNodeBuilder } from 'three/webgpu'
Node.captureStackTrace = true
const builds = (window.__nodeBuilds ??= [])
// Texture slots and whether three can filter each one's value. three reads
// that twice in one build, once to bind the texture and once to declare it,
// and an asynchronous build pauses between the two. A value whose
// filterability changed in a pause gave a shader whose sampler had no
// binding: Light's backdrop failed to link in about one run in ten
// (2026-12-02, m2). A change fails the step on every run, not only when it
// lands in a pause.
const slots = new Map()
let filterable = null
window.__textureFlips = []
const watchSlots = () => {
  for (const [node, slot] of slots) {
    const now = filterable(node.value)
    if (now === slot.filterable || slot.reported) continue
    slot.reported = true
    window.__textureFlips.push({ files: slot.files, from: slot.filterable, to: now })
  }
  requestAnimationFrame(watchSlots)
}
const NodeBuilder = Object.getPrototypeOf(WGSLNodeBuilder.prototype).constructor
const record = (builder) => {
  const files = new Set()
  for (const node of builder.nodes) for (const frame of node.stackTrace?.stack ?? []) files.add(frame.file)
  builds.push({ files: [...files], codes: [builder.vertexShader, builder.fragmentShader, builder.computeShader].filter(Boolean) })
  if (!filterable && typeof builder.isUnfilterable === 'function') {
    filterable = (texture) => !!texture && !builder.isUnfilterable(texture)
    requestAnimationFrame(watchSlots)
  }
  if (!filterable) return
  for (const node of builder.nodes) {
    if (!node.isTextureNode || slots.has(node)) continue
    const created = new Set((node.stackTrace?.stack ?? []).map((frame) => frame.file))
    slots.set(node, { filterable: filterable(node.value), files: [...created], reported: false })
  }
}
// Nodes created while three builds come from three, or from the body of a
// \`Fn\` whose call node already carries the scene's frame. A scene node
// created during an async build's pause loses its frame, which can fail a
// step but never pass one. Builds overlap, so capture comes back on only
// when the last one running has finished.
let building = 0
const uncaptured = (run) => {
  building++
  Node.captureStackTrace = false
  const restore = () => {
    building--
    if (building === 0) Node.captureStackTrace = true
  }
  try {
    const result = run()
    if (result instanceof Promise) return result.finally(restore)
    restore()
    return result
  } catch (error) {
    restore()
    throw error
  }
}
const build = NodeBuilder.prototype.build
NodeBuilder.prototype.build = function () {
  return uncaptured(() => {
    const result = build.call(this)
    record(this)
    return result
  })
}
const buildAsync = NodeBuilder.prototype.buildAsync
NodeBuilder.prototype.buildAsync = function () {
  return uncaptured(async () => {
    const result = await buildAsync.call(this)
    record(this)
    return result
  })
}
`
  },
}
