// Flight crumple readback — the sampled texture and the canvas must belong
// to the same color draw. The canvas texture expires at presentation.

const probe = 'flight-crumple'

export const sourcePatches = [
  {
    probe,
    file: 'packages/react/src/gpu/gpuGeometry.ts',
    prefix: "import { GPU_TEXTURE_USAGE_COPY_SRC } from './gpuConstants'\n",
    edits: [
      {
        marker: '        GPU_TEXTURE_USAGE_TEXTURE_BINDING |',
        replacement: '        GPU_TEXTURE_USAGE_COPY_SRC | GPU_TEXTURE_USAGE_TEXTURE_BINDING |',
      },
      {
        marker: '    views = createSurfaceTextureViews(texture, mipCount)',
        replacement: `    views = createSurfaceTextureViews(texture, mipCount)
    window.__crumple.views.set(views.raw, texture)
    window.__crumple.views.set(views.srgb, texture)
    window.__crumple.views.set(views.mip0Raw, texture)
    window.__crumple.views.set(views.mip0Srgb, texture)`,
      },
    ],
  },
  {
    probe,
    file: 'packages/react/src/gpu/surfaceDrawState.ts',
    edits: [{
      marker: '\n    return group\n',
      replacement: '\n    window.__crumple.groups.set(group, window.__crumple.views.get(view))\n    return group\n',
    }],
  },
  {
    probe,
    file: 'packages/react/src/gpu/webgpuDraws.ts',
    edits: [{
      marker: '  pass.drawIndexed(count, 1, first)',
      replacement: `  pass.drawIndexed(count, 1, first)
  if (pipe.label === 'flight-card-aero-color' && count > 0) {
    window.__crumple.source = window.__crumple.groups.get(bg)
  }`,
    }],
  },
  {
    probe,
    file: 'packages/react/src/gpu/webgpu.ts',
    edits: [{
      marker: '      onSubmitted()',
      replacement: `      window.__crumple.submitted(device, colorTex)
      onSubmitted()`,
    }],
  },
  {
    probe,
    file: 'apps/lab/src/scenes/flight/FlightCardSurface.tsx',
    prefix: `window.__crumple.redraw = () => requestGpuFrame('flight')
`,
    edits: [{
      marker: '      const more = stepFlightFrame({',
      replacement: `      const pinned = window.__crumple.pinned
      if (pinned && ctx.presentation === 'scene' && id === 'c1') {
        ctx.setPose(pinned.pose)
        ctx.setUniforms(pinned.uniforms)
        return false
      }
      const more = stepFlightFrame({`,
    }],
  },
]
