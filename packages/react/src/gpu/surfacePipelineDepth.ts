// Surface pipelines — every pipeline that draws into the canvas, with the depth
// state it was built with and the four-sample version that can be built from it.
//
// The law: each pipeline that draws into the canvas is built here, so each one
// has a four-sample version. A frame draws with four samples per pixel only
// when all its draws have theirs (solidFrames.ts), so one pipeline built
// elsewhere keeps its whole canvas at one sample. Pipelines that draw into a
// texture of their own, such as the shadow masks, are not built here.
//
// Input needs the depth state of the pipeline that actually drew. A dynamic
// material can select its fallback at draw time, and WebGPU exposes no
// descriptor on the resulting pipeline, so it is kept at creation.
//
// Ownership: this module builds pipelines; solidFrames.ts decides when the
// four-sample versions are built and which frames draw with them.

export interface SurfaceDepth {
  readonly depthTest: boolean
  readonly depthWrite: boolean
}

interface PipelineSettings extends SurfaceDepth {
  readonly bias?: Pick<GPUDepthStencilState, 'depthBias' | 'depthBiasSlopeScale'>
}

/** The depth state of a draw that lies under or over a card, such as a shadow or a light. */
export const DEPTH_TEST_ONLY: SurfaceDepth = { depthTest: true, depthWrite: false }

/** The samples per pixel of a solid frame, the only count above 1 WebGPU has. */
export const SOLID_SAMPLES = 4

/** The pipelines built for one device's canvas, each with the descriptor it was built from. */
interface CanvasPipelines {
  readonly built: Map<GPURenderPipeline, GPURenderPipelineDescriptor>
  /** Set once the canvas builds four-sample versions: hears each new pipeline, and returns what its material waits for. */
  onBuilt: ((pipeline: GPURenderPipeline) => Promise<void> | undefined) | null
}

const pipelineDepth = new WeakMap<GPURenderPipeline, SurfaceDepth>()
const canvasPipelines = new WeakMap<GPUDevice, CanvasPipelines>()

export function canvasPipelinesOf(device: GPUDevice): CanvasPipelines {
  let pipelines = canvasPipelines.get(device)
  if (!pipelines) {
    pipelines = { built: new Map(), onBuilt: null }
    canvasPipelines.set(device, pipelines)
  }
  return pipelines
}

export async function createSurfacePipeline(
  device: GPUDevice,
  material: PipelineSettings,
  colorWrite: boolean,
  descriptor: Omit<GPURenderPipelineDescriptor, 'depthStencil' | 'multisample'>,
): Promise<GPURenderPipeline> {
  const depthTest = material.depthTest
  const depthWrite = colorWrite && material.depthWrite
  const full: GPURenderPipelineDescriptor = {
    ...descriptor,
    depthStencil: {
      format: 'depth24plus',
      depthWriteEnabled: depthWrite,
      depthCompare: depthTest ? 'less-equal' : 'always',
      ...material.bias,
    },
  }
  const pipeline = await device.createRenderPipelineAsync(full)
  pipelineDepth.set(pipeline, { depthTest, depthWrite })
  const canvas = canvasPipelinesOf(device)
  canvas.built.set(pipeline, full)
  await canvas.onBuilt?.(pipeline)
  return pipeline
}

/** Builds the version of `pipeline` a solid frame draws with; rejects for a pipeline `createSurfacePipeline` did not build. */
export async function createSolidVersion(device: GPUDevice, pipeline: GPURenderPipeline): Promise<GPURenderPipeline> {
  const descriptor = canvasPipelinesOf(device).built.get(pipeline)
  const depth = pipelineDepth.get(pipeline)
  if (!descriptor || !depth) throw new Error('its pipeline was not built from a Material Manifest')
  const solid = await device.createRenderPipelineAsync({ ...descriptor, multisample: { count: SOLID_SAMPLES } })
  pipelineDepth.set(solid, depth)
  return solid
}

export function submittedDepth(pipeline: GPURenderPipeline): SurfaceDepth | undefined {
  return pipelineDepth.get(pipeline)
}
