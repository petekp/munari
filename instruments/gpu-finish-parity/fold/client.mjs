import { observeWork, workDelta } from '../../shared-light-layout/observe.mjs'
import { sheet } from './fixture.tsx'

const frame = () => new Promise(requestAnimationFrame)
let meter
async function measure() {
  const renderer = sheet.renderer()
  if (!sheet.ready() || !renderer.device.features.has('timestamp-query'))
    throw Error('Hardware GPU timestamps required')
  meter ??= observeWork()
  const before = meter.state(sheet),
    gpu = meter.start()
  let interrupted = document.hidden
  const interrupt = () => {
    interrupted = true
  }
  document.addEventListener('visibilitychange', interrupt)
  try {
    for (let i = 0; i < 52; i++) {
      sheet.light(Math.cos((i * Math.PI) / 26))
      await frame()
    }
    meter.stop()
    await renderer.device.queue.onSubmittedWorkDone()
    await frame()
    await frame()
    const work = workDelta(before, meter.state(sheet))
    if (
      interrupted ||
      !sheet.ready() ||
      work.paints ||
      work.uploads ||
      gpu.resolved !== gpu.values.length ||
      Math.abs(gpu.resolved - work.draws) > 1 ||
      gpu.resolved < 48 ||
      renderer.validationErrors.length
    )
      throw Error(
        'Incomplete fold timing ' +
          JSON.stringify({ work, timestamps: gpu.resolved, errors: renderer.validationErrors }),
      )
    return { first: sheet.first(), work, gpu: gpu.values }
  } finally {
    meter.stop()
    document.removeEventListener('visibilitychange', interrupt)
  }
}
window.foldCheck = { ...sheet, measure }
