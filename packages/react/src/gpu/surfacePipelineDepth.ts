// Surface pipeline depth — input needs the depth state of the pipeline that actually drew.
// A dynamic material can select its fallback at draw time. WebGPU exposes no
// depth descriptor on the resulting pipeline, so retain it at creation.
export interface SurfaceDepth {
  readonly depthTest: boolean
  readonly depthWrite: boolean
}

const pipelineDepth = new WeakMap<GPURenderPipeline, SurfaceDepth>()

export async function createSurfacePipeline(
  device: GPUDevice,
  material: SurfaceDepth,
  colorWrite: boolean,
  descriptor: Omit<GPURenderPipelineDescriptor, 'depthStencil'>,
): Promise<GPURenderPipeline> {
  const depthTest = material.depthTest
  const depthWrite = colorWrite && material.depthWrite
  const pipeline = await device.createRenderPipelineAsync({
    ...descriptor,
    depthStencil: {
      format: 'depth24plus',
      depthWriteEnabled: depthWrite,
      depthCompare: depthTest ? 'less-equal' : 'always',
    },
  })
  pipelineDepth.set(pipeline, { depthTest, depthWrite })
  return pipeline
}

export function submittedDepth(pipeline: GPURenderPipeline): SurfaceDepth | undefined {
  return pipelineDepth.get(pipeline)
}
