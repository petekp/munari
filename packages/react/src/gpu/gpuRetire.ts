// GPU resource retirement — defers `.destroy()` until the active frame submits.
//
// The law: a buffer or texture retired while a GPU frame is open stays alive
// until the outermost `endGpuFrame(device)` runs, after `queue.submit()`. A
// resource retired outside any open frame destroys immediately, and
// `flushGpuRetirements(device)` drains everything before `device.destroy()`.
//
// The fault: several `/gpu` seams destroyed previous buffers and textures
// synchronously during reallocations, pool growth, or `onFrame`-triggered
// mutations while an encoded pass still referenced them, which makes WebGPU
// reject the entire frame's command buffer (decisions.md #111).
//
// Ownership: `host.ts` and `webgpu.ts` bracket frame scopes; every other
// `/gpu` module retires buffers and textures through `retireGpuResource`.
// `gpu-retire/no-direct-gpu-destroy` rejects raw `.destroy()` calls outside
// this module (and `device.destroy()` in `webgpu.ts`).

interface DestroyableGpuResource {
  destroy(): void
}

interface DeviceRetirementState {
  depth: number
  readonly queue: DestroyableGpuResource[]
}

const states = new WeakMap<GPUDevice, DeviceRetirementState>()

function drain(state: DeviceRetirementState): void {
  while (state.queue.length > 0) {
    state.queue.shift()?.destroy()
  }
}

export function beginGpuFrame(device: GPUDevice): void {
  let state = states.get(device)
  if (!state) {
    state = { depth: 0, queue: [] }
    states.set(device, state)
  }
  state.depth += 1
}

export function endGpuFrame(device: GPUDevice | null | undefined): void {
  if (!device) return
  const state = states.get(device)
  if (!state || state.depth === 0) return
  state.depth -= 1
  if (state.depth === 0) drain(state)
}

export function retireGpuResource(device: GPUDevice, resource: DestroyableGpuResource | null | undefined): void {
  if (!resource) return
  const state = states.get(device)
  if (state && state.depth > 0) state.queue.push(resource)
  else resource.destroy()
}

export function flushGpuRetirements(device: GPUDevice): void {
  const state = states.get(device)
  if (!state) return
  state.depth = 0
  drain(state)
}
