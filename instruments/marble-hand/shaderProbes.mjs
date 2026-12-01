// Shader probes — page-side counters for shader failures and for which
// material each node build really used, installed before any page script.
//
// Ownership: run.mjs installs this with evaluateOnNewDocument and reads the
// `window.__marble*` hooks. The function is serialized into the page, so it
// closes over nothing from this module.

// Runs before any page script. Shader failures are counted for every renderer
// in the page, which is stricter than the hand renderer's program list this
// replaced: WebGPU compile errors, the validation scopes Three opens around
// pipeline creation, rejected async pipelines, and WebGL 2 link failures.
// A node graph that throws while building raises none of those: Three draws a
// plain NodeMaterial in its place and only logs. So the hand renderer's
// `debug.onNodeBuilderCreated` records which material each build really used.
//
// A SurfaceCanvas builds an object's pipelines on clones of its material and
// the real draw reuses them (decisions.md #81), so no build names the hand's
// own material instance. A clone keeps its source's name, so builds are
// recorded by material name. Measured on m2, 2026-12-01: the hand's chrome
// material was built on a clone with another uuid, and a lookup by instance
// found nothing.
export function installShaderProbes() {
  let failures = 0
  const builds = []
  const materials = new Map()
  // A build's material and shader exist only once it finishes, so entries
  // are settled when read, then dropped.
  const settle = () => {
    for (let index = builds.length - 1; index >= 0; index--) {
      const { builder, material, hand } = builds[index]
      // NodeBuilder starts with a null shader and assigns it when built.
      if (builder.fragmentShader === null) continue
      builds.splice(index, 1)
      const substituted = builder.material !== material
      if (substituted) failures++
      if (!hand) continue
      const record = materials.get(material.name) ?? { built: 0, substituted: 0 }
      if (substituted) record.substituted++
      else if (builder.fragmentShader.length > 0) record.built++
      materials.set(material.name, record)
    }
  }
  window.__marbleShaderFailures = () => {
    settle()
    return failures
  }
  window.__marbleHandBuild = (material) => {
    settle()
    return materials.get(material?.name) ?? { built: 0, substituted: 0 }
  }
  let state
  Object.defineProperty(window, '__r3f', {
    configurable: true,
    get: () => state,
    set(value) {
      state = value
      value.gl.debug.onNodeBuilderCreated = (builder, renderObject) => {
        builds.push({
          builder,
          material: renderObject.material,
          hand: renderObject.object.name === 'marble-hand-sculpture',
        })
      }
    },
  })
  if ('GPUDevice' in globalThis) {
    const createShaderModule = GPUDevice.prototype.createShaderModule
    GPUDevice.prototype.createShaderModule = function (descriptor) {
      const module = createShaderModule.call(this, descriptor)
      void module.getCompilationInfo().then((info) => {
        if (info.messages.some((message) => message.type === 'error')) failures++
      })
      return module
    }
    const popErrorScope = GPUDevice.prototype.popErrorScope
    GPUDevice.prototype.popErrorScope = function () {
      return popErrorScope.call(this).then((error) => {
        if (error) failures++
        return error
      })
    }
    const createRenderPipelineAsync = GPUDevice.prototype.createRenderPipelineAsync
    GPUDevice.prototype.createRenderPipelineAsync = function (descriptor) {
      return createRenderPipelineAsync.call(this, descriptor).catch((error) => {
        failures++
        throw error
      })
    }
  }
  const failedPrograms = new WeakSet()
  const getProgramParameter = WebGL2RenderingContext.prototype.getProgramParameter
  WebGL2RenderingContext.prototype.getProgramParameter = function (program, name) {
    const value = getProgramParameter.call(this, program, name)
    if (name === this.LINK_STATUS && value === false && !failedPrograms.has(program)) {
      failedPrograms.add(program)
      failures++
    }
    return value
  }
}
