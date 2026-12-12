// WebGPU flag constants — the spec's buffer usage, texture usage, shader stage
// and color write values, as plain numbers.
//
// The law: every /gpu module reads these values from this module. The
// `GPUBufferUsage` family of globals exists only where the browser exposes
// WebGPU, and the runtime's unit tests drive it with stub devices where it
// does not. Copies of these tables had spread to five modules by 2026-12-11.
//
// Ownership: values fixed by the WebGPU specification; this module holds the
// runtime's only copy (tests/boundary.test.ts).

export const GPU_BUFFER_USAGE = {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  INDEX: 0x0010,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  QUERY_RESOLVE: 0x0200,
} as const

export const GPU_TEXTURE_USAGE = {
  COPY_SRC: 0x0001,
  COPY_DST: 0x0002,
  TEXTURE_BINDING: 0x0004,
  RENDER_ATTACHMENT: 0x0010,
} as const

export const GPU_SHADER_STAGE = {
  VERTEX: 0x1,
  FRAGMENT: 0x2,
} as const

export const GPU_COLOR_WRITE_ALL = 0xf
