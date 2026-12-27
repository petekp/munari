import { expect, it } from 'vitest'
import { compareLossTrace } from './lossTrace'

const sync = [
  { syncId: 'munari-start', earliest: 0, latest: 2 },
  { syncId: 'munari-end', earliest: 8000, latest: 8002 },
]
const base = { pid: 5, tid: 10, ph: 'I', args: {} }
const trace = {
  lost: false,
  sync,
  events: [
    ...sync.map(({ syncId, earliest }) => ({ ...base, ts: earliest + 1, name: 'clock_sync', args: { sync_id: syncId } })),
    { ...base, ts: 2000, name: 'munari-request-1' },
    { ...base, ts: 3200, name: 'munari-frame-2' },
    { ...base, ts: 3100, name: 'ProxyMain::BeginMainFrame', ph: 'X', dur: 500, args: { begin_frame_id: 1 } },
    { ...base, ts: 3100, name: 'SendBeginMainFrame', ph: 'f', id: 42 },
    { ...base, ts: 3000, name: 'SendBeginMainFrame', ph: 's', id: 42, tid: 12 },
    { ...base, ts: 3000, name: 'SendBeginMainFrame', tid: 12,
      args: { main_frame_pipeline: { begin_frame_id: { source_id: 20, sequence_number: 1 } } } },
    { ...base, ts: 500, name: 'PipelineReporter', ph: 'b', tid: 12,
      args: { frame_reporter: { frame_source: 10, frame_sequence: 1, state: 'STATE_DROPPED' } } },
    { ...base, ts: 2900, name: 'PipelineReporter', ph: 'b', tid: 12,
      args: { frame_reporter: { frame_source: 20, frame_sequence: 1, state: 'STATE_PRESENTED_ALL' } } },
    ...[900, 4200, 6001].map(ts => ({ ...base, name: 'Display::FrameDisplayed', pid: 6, ts })),
  ],
}
const chrome = [{ pageFrame: 1, index: 0, t: 10 }, { pageFrame: 4, index: 1, t: 60 }]
const images = [
  { pageFrame: 1, index: 0, t: 1 },
  { pageFrame: 2, index: 1, t: 4.4 },
  { pageFrame: 2, index: 2, t: 4.7 },
  { pageFrame: null, index: 3, t: 5, value: { solidRGBA: [235, 235, 235, 255] } },
  { pageFrame: null, index: 4, t: 5.5, value: { solidRGBA: null } },
  { pageFrame: 4, index: 5, t: 6 },
]

it('distinguishes a display-only frame from a shared gap across a compositor sequence restart', () => {
  const { frames, gaps } = compareLossTrace(trace, 1, 4, [1], chrome, images)
  expect(gaps).toEqual([{ first: 2, last: 3, before: 0, after: 5, blankImages: [3], feedback: [{ pid: 6, us: 4200 }] }])
  expect(frames[1]?.pipeline).toEqual({ source: 20, sequence: 1, states: ['STATE_PRESENTED_ALL'] })
  expect(frames[1]?.chrome).toEqual([])
  expect(frames[1]?.images.map(image => image.index)).toEqual([1, 2])
  expect(frames[2]?.images).toEqual([])
  expect(frames[2]?.pipeline).toBeNull()
})

it('withholds time alignment when a clock check fails and refuses ambiguous compositor work', () => {
  const broken = { ...trace, sync: [], events: trace.events.concat({ ...base, ts: 3100, name: 'SendBeginMainFrame', ph: 'f', id: 99 }) }
  const result = compareLossTrace(broken, 1, 4, [1], chrome, images)
  expect(result.aligned).toBe(false)
  expect(result.gaps[0]?.feedback).toBeNull()
  expect(result.frames[1]?.pipeline).toBeNull()
  expect(result.problems.length).toBeGreaterThan(0)
})
