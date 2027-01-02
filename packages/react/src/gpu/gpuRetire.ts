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
  epoch: number
  readonly queue: DestroyableGpuResource[]
  retireListeners?: Set<(resource: DestroyableGpuResource) => void>
}

const states = new WeakMap<GPUDevice, DeviceRetirementState>()

function ensureState(device: GPUDevice): DeviceRetirementState {
  let state = states.get(device)
  if (!state) {
    state = { depth: 0, epoch: 0, queue: [] }
    states.set(device, state)
  }
  return state
}

function drain(state: DeviceRetirementState): void {
  while (state.queue.length > 0) {
    state.queue.shift()?.destroy()
  }
}

export function beginGpuFrame(device: GPUDevice): void {
  const state = ensureState(device)
  if (state.depth === 0) state.epoch += 1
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
  if (state) {
    if (state.retireListeners) for (const listener of state.retireListeners) listener(resource)
    if (state.depth > 0) {
      state.queue.push(resource)
      return
    }
  }
  resource.destroy()
}

/** Monotonic frame epoch while a GPU frame is open, or -1 outside any frame. */
export function gpuFrameEpoch(device: GPUDevice): number {
  const state = states.get(device)
  return state && state.depth > 0 ? state.epoch : -1
}

/** Notifies `listener` immediately when any resource is retired on `device`. */
export function onGpuResourceRetire(
  device: GPUDevice,
  listener: (resource: DestroyableGpuResource) => void,
): () => void {
  const state = ensureState(device)
  const listeners = (state.retireListeners ??= new Set())
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function flushGpuRetirements(device: GPUDevice): void {
  const state = states.get(device)
  if (!state) return
  state.depth = 0
  drain(state)
}
