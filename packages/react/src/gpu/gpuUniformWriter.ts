// Uniform writer — a uniform buffer's CPU copy that reaches the GPU only on
// the frames its values change.
//
// The law: a draw whose uniforms hold the same values as the last write
// queues no write. Each `writeBuffer` is a command the GPU process copies,
// so a Surface at rest under a canvas that draws every frame paid one per
// buffer per frame. Until 2026-12-11 the silhouette shadow wrote its four
// buffers every frame, and the shadow-apart and pad draws decided by building
// a string of their values every frame (`probe:idle-render` frame mode).
//
// Ownership: each draw fills `data` and calls `flush`; this module decides
// whether the GPU needs the values.

export interface UniformWriter {
  /** The values the next `flush` writes; fill it in place. */
  readonly data: Float32Array
  /** Writes `data` when it differs from the last write, or when nothing was written yet, and returns whether it wrote. */
  flush(): boolean
}

export function createUniformWriter(device: GPUDevice, buffer: GPUBuffer, data: Float32Array): UniformWriter {
  const written = new Float32Array(data.length)
  let hasWritten = false
  const unchanged = () => {
    for (let i = 0; i < data.length; i++) if (data[i] !== written[i]) return false
    return true
  }
  return {
    data,
    flush() {
      if (hasWritten && unchanged()) return false
      written.set(data)
      hasWritten = true
      device.queue.writeBuffer(buffer, 0, data)
      return true
    },
  }
}
