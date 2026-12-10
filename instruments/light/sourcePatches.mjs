// Light source patches — the markers the Light probes replace in the served Light scene.
// sourcePatches.test.ts checks each one against its file. Each runner applies only
// its own named subset; the exported `sourcePatches` joins them for the test.
// The fixture's observation switches (main.ts): the shader's visibility before
// tint and exposure, and a control whose emitter is parallel to the page.
const shaded = 'vec4(clamp(vec3(shade.mul(float(1).sub(contact)).mul(pool)).mul(tint), 0, 1), 1)'
const sphericalRay = 'basis.tangent.mul(local.x).add(basis.bitangent.mul(local.y)).add(basis.direction.mul(local.z))'
const LAMP = 'apps/lab/src/scenes/light/LightLamp.tsx'
const SHADOW_MATERIAL = 'apps/lab/src/scenes/light/lightShadowMaterial.ts'
const DISPLAY = 'apps/lab/src/scenes/light/lightDisplay.ts'

export const fixturePatches = [
  {
    probe: 'light',
    file: SHADOW_MATERIAL,
    edits: [{
      marker: `    return ${shaded}`,
      replacement: `    return window.__lightObserve.visibility.greaterThan(.5).select(vec4(vec3(visibility), 1), ${shaded})`,
    }],
  },
  {
    probe: 'light',
    file: 'apps/lab/src/scenes/light/lightPaperNodes.ts',
    edits: [{
      marker: `  return ${sphericalRay}`,
      replacement: `  return window.__lightObserve.parallel.greaterThan(.5).select(normalize(basis.direction.add(vec3(samplePoint.mul(sqrt(float(1).sub(cosineLimit.mul(cosineLimit)))), 0))), ${sphericalRay})`,
    }],
  },
]

// Measures the complete lighting redraw; postcard-paper applies the same patch.
export const lightingDrawPatches = [{
  probe: 'light',
  file: LAMP,
  edits: [
    {
      marker: '      renderer = new WebGPURenderer({ canvas, antialias: true, alpha: false, depth: true })',
      replacement: '      renderer = new WebGPURenderer({ canvas, antialias: true, alpha: false, depth: true, trackTimestamp: true })\n      window.__lightRenderer = renderer',
    },
    {
      marker: '      const drew = display.draw(wait, pass.scene, pass.camera, pass.paper, flyer.read())',
      replacement: '      window.__readPaper = flyer.read\n      const drew = display.draw(wait, pass.scene, pass.camera, pass.paper, flyer.read())',
    },
  ],
}, {
  probe: 'light',
  file: DISPLAY,
  edits: [{
    marker: '      if(stale&&drew){shown=current.slice();redrawn=true;version++}',
    replacement: '      if(stale&&drew){shown=current.slice();redrawn=true;version++;window.__lightGpuEnd?.()}',
  }],
}]

export const lightMaterialPatches = [{
  probe: 'light',
  file: SHADOW_MATERIAL,
  edits: [{
    marker: '  material.values.lightHeight.value = lightHeight',
    replacement: '  window.__lightMaterial = material\n  material.values.lightHeight.value = lightHeight',
  }],
}]

export const textEdgePatches = [
  {
    probe: 'light-text-edges',
    file: 'apps/lab/src/scenes/light/lightHeadlineTreatments.ts',
    edits: [{
      // Isolate the native fallback's receiver edge; shader coverage has its own probe.
      marker: '  if(!solid||!shaded)return null',
      replacement: '  return null',
    }],
  },
  {
    probe: 'light-text-edges',
    file: SHADOW_MATERIAL,
    edits: [
      {
        marker: '  material.values.lightHeight.value = lightHeight',
        replacement: '  window.__typeLight=material;\n  material.values.lightHeight.value = lightHeight',
      },
      {
        // The receiver inset becomes a uniform, so each control redraws the same shader.
        marker: 'const GLYPH_RECEIVER_INSET = 1.5\n',
        replacement: 'const GLYPH_RECEIVER_INSET = uniform(1.5)\nwindow.__typeInset = {node: GLYPH_RECEIVER_INSET, original: 1.5}\n',
      },
      { marker: 'ink.lessThan(-GLYPH_RECEIVER_INSET)', replacement: 'ink.lessThan(GLYPH_RECEIVER_INSET.negate())' },
    ],
  },
  {
    probe: 'light-text-edges',
    file: LAMP,
    edits: [{
      marker: '    build()\n    void document.fonts.ready.then(build)\n    const observer = new ResizeObserver(build)',
      replacement: '    window.__buildTypeMask=build;\n    build()\n    void document.fonts.ready.then(build)\n    const observer = new ResizeObserver(build)',
    }],
  },
]

export const sourcePatches = [...fixturePatches, ...lightingDrawPatches, ...lightMaterialPatches, ...textEdgePatches]
