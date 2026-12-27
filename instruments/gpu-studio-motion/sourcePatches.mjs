// Studio motion probe — a rejected bind group runs the spring step without
// encoding a card draw or producing a draw receipt.
export const sourcePatches = [{
  probe: 'gpu-studio-motion',
  file: 'apps/lab/src/scenes/gpu-studio/gpuStudioMotion.tsx',
  edits: [
    {
      marker: 'const active = card.step(ctx, inScene, motion, uniforms, onMaterialDraw)',
      replacement: `
        const trace = window.__flightTrace
        if (trace) {
          const write = ctx.setUniforms
          ctx.setUniforms = values => { trace.values = values; write(values) }
        }
        const active = card.step(ctx, inScene, motion, uniforms, onMaterialDraw)
        if (trace) trace.frame = {
          phase: ctx.phase, before: ctx.presentation, target: inScene,
          pose: ctx.pose, base: ctx.basePose, values: trace.values,
          destination: { ...motion.offset, ...motion.uniforms },
          stiffnessPerMass: motion.stiffness / (motion.mass ?? 1),
          dampingPerMass: motion.damping / (motion.mass ?? 1),
          requestedMaterial: material.name,
        }
      `,
    },
    {
      marker: 'const card = prepareShadow(factory.create(renderer))',
      replacement: `
        const original = factory.create(renderer)
        const trace = window.__flightTrace
        const delay = trace?.delay === material.name
        const mask = original.shadowMask
        const card = prepareShadow(delay && mask ? {
          ...original,
          ready: Promise.all([original.ready, new Promise(resolve => { trace.release = resolve })]),
          shadowMask: {
            ...mask,
            pipeline(onReady) {
              let released = false
              if (trace.maskReleased) return mask.pipeline(onReady)
              trace.releaseMask = () => {
                if (released) return
                trace.maskReleased = released = true
                if (mask.pipeline(onReady) || mask.failed()) onReady()
              }
              return null
            },
          },
        } : original)
      `,
    },
    {
      marker: 'offsets.setTargets(lifted ? motion.offset : PAGE_OFFSET)',
      replacement: 'if (!window.__flightTrace?.ignorePose) offsets.setTargets(lifted ? motion.offset : PAGE_OFFSET)',
    },
    {
      marker: 'const group = card.ensureBindGroup(view, sampler)',
      replacement: `
        const trace = window.__flightTrace
        const blockFirst = trace?.block === 'first' && trace.frame?.phase === 'gl' && trace.frame.before === 'page'
        if (blockFirst || (trace?.block === 'return' && awaitingFlatDraw)) {
          trace.blocked++
          return null
        }
        const group = card.ensureBindGroup(view, sampler)
        if (group && trace) renderer.onSamplingDrawComplete(receipt => {
          trace.receipt = receipt
          trace.frame.material = material.name
        })
      `,
    },
    {
      marker: "setState(next === 'scene' ? 'scene' : 'page')",
      replacement: `
        window.__flightTrace?.presentations.push(next)
        setState(next === 'scene' ? 'scene' : 'page')
      `,
    },
  ],
}, {
  probe: 'gpu-studio-motion',
  file: 'apps/lab/src/behaviors/spring.ts',
  edits: [{
    marker: 'state = { value: state.value, velocity: state.velocity, target }',
    replacement: `
      const slow = window.__flightTrace?.slowTarget === target
      state = { value: state.value, velocity: slow ? state.velocity / 2 : state.velocity, target }
    `,
  }],
}]
