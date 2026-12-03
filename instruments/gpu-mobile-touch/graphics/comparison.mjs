const orders = [
  ['native', 'identity', 'amber'],
  ['identity', 'amber', 'native'],
  ['amber', 'native', 'identity'],
  ['amber', 'identity', 'native'],
  ['native', 'amber', 'identity'],
  ['identity', 'native', 'amber'],
]
const schedule = orders.flatMap((order, block) =>
  order.map((mode) => ({ block: block + 1, mode, measure: 'timing' })),
)
for (const mode of ['native', 'identity', 'amber']) schedule.push({ block: 0, mode, measure: 'pixels' })
const key = 'munari-single-window-comparison-v1'
const status = document.getElementById('status')
const action = document.getElementById('start')
const armPage = Boolean(document.getElementById('root'))
const saved = sessionStorage.getItem(key)
const state = saved
  ? JSON.parse(saved)
  : { trip: crypto.randomUUID(), seq: 0, trials: [], interruptions: [], confirmed: false }
const retain = () => sessionStorage.setItem(key, JSON.stringify(state))
let step = 'opening the trial'
let wake
let finished = false

function diagnose(name, detail = '') {
  step = name
  const body = JSON.stringify({
    event: 'comparison ' + name,
    detail: JSON.stringify({ trip: state.trip, trial: state.trials.length + 1, detail }).slice(0, 430),
    secure: isSecureContext,
    gpu: Boolean(navigator.gpu),
  })
  void fetch('./startup', { method: 'POST', headers: { 'content-type': 'application/json' }, body }).catch(
    () => {},
  )
}
async function save(name, complete = false) {
  const body = JSON.stringify({
    ...state,
    seq: ++state.seq,
    name,
    finished: complete,
    experiment: 'phone-comparison',
    browser: navigator.userAgent,
    schedule,
  })
  retain()
  const r = await fetch('./result', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  if (!r.ok) throw Error('The test could not save its result')
  if (complete) {
    state.confirmed = true
    retain()
  }
}
function navigate() {
  const spec = schedule[state.trials.length]
  const url = new URL(spec ? './arm.html' : './comparison.html', location.href)
  url.search = new URLSearchParams({ run: state.trip, part: String(state.trials.length + 1) }).toString()
  location.replace(url)
}
function showDone() {
  status.textContent = 'Comparison saved. You can close Safari.'
  action.hidden = true
  const next = document.getElementById('next')
  if (next) next.hidden = false
}
async function finishSaving() {
  status.textContent = 'Saving your completed comparison…'
  action.hidden = true
  try {
    if (!state.confirmed) await save('comparison-complete', true)
    if (armPage) navigate()
    else showDone()
  } catch {
    status.textContent = 'Your measurements are on this phone. Tap Retry save.'
    action.hidden = false
    action.textContent = 'Retry save'
    action.onclick = finishSaving
  }
}
async function fail(error) {
  if (finished) return
  finished = true
  const message = String(error.message ?? error)
  const details = {
    index: state.trials.length,
    step,
    message,
    visibility: document.visibilityState,
    viewport: [innerWidth, innerHeight],
    videos: [...document.querySelectorAll('video')]
      .slice(0, 3)
      .map((v) => [v.readyState, v.paused, v.currentTime]),
  }
  state.interruptions.push(details)
  await save('trial-interrupted').catch(() => {})
  status.textContent = message + '. The diagnostic was recorded.'
  action.hidden = false
  action.textContent = 'Retry this scroll'
  action.onclick = navigate
  await wake?.release().catch(() => {})
}
async function runArm() {
  const spec = schedule[state.trials.length]
  if (!spec) {
    await finishSaving()
    return
  }
  const title =
    spec.measure === 'timing' ? `Scroll ${state.trials.length + 1} of 18.` : 'Checking the video pixels.'
  status.textContent = title + ' Leave Safari open. It scrolls by itself.'
  diagnose('document loaded', spec.mode)
  const timeout = setTimeout(() => {
    void fail(Error('Stopped while ' + step))
  }, 30000)
  void navigator.wakeLock
    ?.request('screen')
    .then((lock) => {
      wake = lock
    })
    .catch(() => {})
  try {
    diagnose('loading video code', spec.mode)
    const { runComparison } = await import('./comparisonArm.tsx')
    const data = await runComparison(spec.mode, spec.measure === 'pixels', diagnose)
    if (finished) return
    clearTimeout(timeout)
    const badTravel = Math.max(...data.frames.map((f) => f[1])) < 0.94 * data.distance
    if (data.issues.length || badTravel || data.videoCount !== 8)
      throw Error('Invalid scroll: ' + JSON.stringify({ issues: data.issues, badTravel }))
    state.trials.push({ ...spec, data })
    await save(
      state.trials.length === schedule.length ? 'comparison-complete' : 'trial-complete',
      state.trials.length === schedule.length,
    )
    finished = true
    await wake?.release().catch(() => {})
    navigate()
  } catch (error) {
    if (state.trials.length === schedule.length) await finishSaving()
    else await fail(error)
  } finally {
    clearTimeout(timeout)
  }
}
if (armPage) {
  void runArm()
} else if (state.trials.length === schedule.length) void finishSaving()
else {
  if (state.trials.length) action.textContent = 'Resume comparison'
  action.onclick = async () => {
    action.disabled = true
    try {
      await save('comparison-start')
      navigate()
    } catch (error) {
      action.disabled = false
      await fail(error)
    }
  }
  if (new URL(location.href).searchParams.get('start') === '1') action.click()
}
