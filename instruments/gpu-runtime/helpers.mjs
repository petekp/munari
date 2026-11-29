// Shared idle-settlement helper for `instruments/gpu-runtime/` WebGPU gate.
//
// Ownership: `instruments/gpu-runtime/` Linux SwiftShader + hardware WebGPU checks.

import assert from 'node:assert/strict'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function waitForStudioIdle(page) {
  await page.waitForFunction(() => {
    const s = window.__gpuStudio?.stats?.()
    return Boolean(s && s.renderCount > 0 && s.workClaims === 0)
  }, { timeout: 10_000 })
  const deadline = Date.now() + 2500
  let settled = false
  let last0 = 0
  let last1 = 0
  while (Date.now() < deadline) {
    const r0 = await page.evaluate(() => window.__gpuStudio?.stats?.())
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    )
    await sleep(200)
    const r1 = await page.evaluate(() => window.__gpuStudio?.stats?.())
    last0 = r0?.renderCount ?? 0
    last1 = r1?.renderCount ?? 0
    if (r0 && r1 && r1.renderCount === r0.renderCount && r1.workClaims === 0) {
      settled = true
      break
    }
  }
  assert.ok(settled, `gpu-studio did not settle within 2500ms (renders ${last0} -> ${last1})`)
}
