// Alpha discard floor — the coverage below which a Surface fragment is discarded.
//
// The law: a fragment is discarded only when an 8-bit target rounds its alpha
// to zero, below half a level (0.5 / 255). Any alpha the target keeps draws, so
// a scene copy keeps the faint coverage its page copy keeps (decisions.md #119).
//
// The fault: shaders discarded below 0.004, 0.002 or 0.001, each written as its
// own literal. At 0.004 they discarded alpha 1/255 (0.0039), which the page's
// 8-bit copy keeps, so gpu-studio's flight, note and card-selection handoffs
// differed by one level on 7,316 px at DPR 1 and 29,372 px at DPR 2. With every
// floor at 0.002 they differed on none (gate:handoff-fidelity, m2, both
// engines, 2026-12-11).
//
// Ownership: core holds the value. The binding's TSL and WGSL read it, and
// `@petepetrash/munari-cli/author` re-exports it to TypeGPU materials, which
// `munari compile` inlines into their WGSL.

export const ALPHA_DISCARD_FLOOR = 0.5 / 255
