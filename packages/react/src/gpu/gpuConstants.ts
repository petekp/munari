// WebGPU flag constants — the spec's buffer usage, texture usage, shader
// stage, color write and map mode values, as plain numbers.
//
// The law: every /gpu module and every instrument reads these values from
// this module. The `GPUBufferUsage` family of globals exists only where the
// browser exposes WebGPU, and the runtime's unit tests drive it with stub
// devices where it does not. Copies of these tables had spread to five runtime
// modules and six probe modules by 2026-12-11.
//
// Ownership: values fixed by the WebGPU specification; this module holds the
// repo's only copy (tests/gpuRuntimeBoundary.test.ts).

export const GPU_BUFFER_USAGE_MAP_READ = 0x0001
export const GPU_BUFFER_USAGE_COPY_SRC = 0x0004
export const GPU_BUFFER_USAGE_COPY_DST = 0x0008
export const GPU_BUFFER_USAGE_INDEX = 0x0010
export const GPU_BUFFER_USAGE_VERTEX = 0x0020
export const GPU_BUFFER_USAGE_UNIFORM = 0x0040
export const GPU_BUFFER_USAGE_STORAGE = 0x0080
export const GPU_BUFFER_USAGE_QUERY_RESOLVE = 0x0200

export const GPU_TEXTURE_USAGE_COPY_DST = 0x0002
export const GPU_TEXTURE_USAGE_TEXTURE_BINDING = 0x0004
export const GPU_TEXTURE_USAGE_STORAGE_BINDING = 0x0008
export const GPU_TEXTURE_USAGE_RENDER_ATTACHMENT = 0x0010
export const GPU_TEXTURE_USAGE_TRANSIENT_ATTACHMENT = 0x0020

export const GPU_SHADER_STAGE_VERTEX = 0x1
export const GPU_SHADER_STAGE_FRAGMENT = 0x2
export const GPU_SHADER_STAGE_COMPUTE = 0x4

export const GPU_COLOR_WRITE_ALL = 0xf

export const GPU_MAP_MODE_READ = 0x0001
