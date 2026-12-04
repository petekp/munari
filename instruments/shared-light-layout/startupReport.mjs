// Joins the first accepted Surface to the capture and pipeline used by its submitted color draw.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { checkMaterialSweep } from './materialSweep.ts'

const [input, output] = process.argv.slice(2)
assert.ok(input, 'Pass a saved material-cost receipt and an optional trace-event JSON output path')
const record = JSON.parse(await readFile(input, 'utf8'))
assert.equal(record.name, 'material-cost')
assert.equal(record.finished, true)
assert.deepEqual(record.failures, [])
assert.equal(record.timings.length, 1)
assert.equal(record.engine, 'snapdom')
checkMaterialSweep(record.timings[0])
assert.ok(record.context.secure && record.materialCost.mode === 'opaque')
const profile = record.profile
const summary = { run: profile.run, arm: profile.arm, firstAccepted: record.materialCost.firstSceneAt }
if (profile.arm === 'control') {
  assert.equal(profile.trace, null)
  assert.ok(!output, 'A control navigation has no startup trace to export')
  console.log(JSON.stringify(summary, null, 2))
} else {
  const trace = profile.trace
  assert.ok(!trace.overflow, 'Incomplete trace: event limit reached')
  assert.deepEqual(trace.missing, [])
  const events = trace.events
  function matches(name, fields = {}) {
    return events.filter(
      (event) => event.name === name && Object.entries(fields).every(([key, value]) => event[key] === value),
    )
  }
  function one(name, fields = {}) {
    const found = matches(name, fields)
    assert.equal(found.length, 1, 'Expected one ' + name + ' ' + JSON.stringify(fields))
    return found[0]
  }
  function span(name, object) {
    const end = one(name + '.ready', { object })
    const start = one(name + '.begin', { call: end.call })
    assert.ok(start.at <= end.at)
    return { owner: start.owner, label: start.label, start: start.at, end: end.at }
  }
  assert.equal(one('html.trace').visibility, 'visible')
  assert.deepEqual(matches('visibility'), [])
  const accept = one('surface.accepted')
  assert.equal(accept.callbackAt, summary.firstAccepted)
  const draw = one('draw.receipt', { part: accept.part, color: true })
  assert.ok(draw.kind === 'finish' && draw.phase === 'gl' && draw.triangles > 0)
  const { source, read, generation } = draw
  const raster = one('raster.begin', { source, read })
  const decoded = one('raster.decoded', { source, read })
  const usable = one('paint.usable', { source, read, generation })
  const upload = matches('upload.end', { source, read, generation }).at(-1)
  assert.ok(upload, 'No upload of the drawn generation')
  const finish = one('finish.instance', { material: draw.material })
  const request = one('finish.request', { request: finish.request })
  const manifest = one('finish.manifest', { request: finish.request })
  const bound = one('material.bound', { material: draw.material })
  const prepared = one('material.prepare', { buffer: bound.buffer })
  const textures = one('material.staticReady', { buffer: bound.buffer })
  const ready = one('finish.ready', { material: draw.material, request: finish.request })
  const pair = one('pipeline.pair', { color: draw.pipe })
  const color = span('pipeline', draw.pipe),
    warm = span('pipeline', pair.warm)
  assert.equal(color.label, draw.label)
  assert.ok(color.label.endsWith('-color'))
  assert.equal(warm.label, color.label.slice(0, -6) + '-warm')
  const device = span('device', color.owner),
    adapter = span('adapter', device.owner)
  const submitted = one('frame.submit.end', { frame: draw.frame })
  function ordered(times) {
    assert.ok(
      times.every((at, i) => Number.isFinite(at) && (i === 0 || at >= times[i - 1])),
      JSON.stringify(times),
    )
  }
  ordered([raster.at, decoded.at, usable.at, upload.at, submitted.at, draw.at, accept.at])
  ordered([request.at, manifest.at, prepared.at, textures.at, ready.at, submitted.at])
  ordered([adapter.end, device.start, device.end, color.start, color.end, ready.at])
  ordered([warm.start, warm.end, ready.at])
  const nav = trace.navigation
  assert.equal(nav.entryType, 'navigation')
  const resources = trace.resources.filter((asset) => asset.start <= accept.at)
  const phases = [
    ['HTML navigation', 0, nav.responseEnd],
    ['Navigation to entry module execution', 0, one('entry.running').at],
    ['Workspace request to renderer ready', one('workspace.request').at, one('renderer.ready').at],
    ['Adapter request', adapter.start, adapter.end],
    ['Device request', device.start, device.end],
    ['DOM raster to decoded image', raster.at, decoded.at],
    ['Decoded image to usable paint', decoded.at, usable.at],
    ['Usable paint to completed upload call', usable.at, upload.at],
    ['Finish requested to manifest available', request.at, manifest.at],
    ['Material preparation to static bindings ready', prepared.at, textures.at],
    ['Color pipeline API', color.start, color.end],
    ['Warm pipeline API', warm.start, warm.end],
    ['Selected finish ready to submitted draw', ready.at, submitted.at],
    ['Submitted draw to accepted callback', submitted.at, accept.callbackAt],
  ]
  Object.assign(summary, { part: accept.part, source, read, generation, pipeline: color.label, phases, resources })
  if (output) {
    const traceEvents = []
    const pid = 1
    function thread(tid, name) {
      traceEvents.push({ ph: 'M', name: 'thread_name', pid, tid, args: { name } })
    }
    function duration(tid, name, start, end, args = {}) {
      traceEvents.push({
        name,
        cat: 'Safari startup',
        ph: 'X',
        pid,
        tid,
        ts: Math.round(start * 1000),
        dur: Math.round((end - start) * 1000),
        args,
      })
    }
    thread(1, 'Safari events in observation order')
    for (const [i, event] of events.entries())
      traceEvents.push({
        name: event.name,
        cat: 'Safari startup',
        ph: 'i',
        s: 't',
        pid,
        tid: 1,
        ts: Math.round(event.at * 1000),
        args: { sequence: i, ...event },
      })
    for (const [i, [name, start, end]] of phases.entries()) {
      thread(i + 2, name)
      duration(i + 2, name, start, end)
    }
    for (const [i, asset] of resources.entries()) {
      const tid = i + phases.length + 2
      thread(tid, asset.path)
      duration(tid, asset.path, asset.start, asset.end, asset)
    }
    await writeFile(output, JSON.stringify({ traceEvents, displayTimeUnit: 'ms' }) + '\n')
  }
  console.log(JSON.stringify(summary, null, 2))
}
