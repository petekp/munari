// GPU loss trace — identify the compositor work for a numbered page frame.
// Chrome restarts its frame sequence after a GPU crash. The renderer's
// SendBeginMainFrame flow carries the source as well as the sequence.
// A PipelineReporter state describes that work. Only images show its pixels.

interface TraceEvent {
  name: string
  pid: number
  tid: number
  ts: number
  ph: string
  dur?: number
  id?: number
  args: {
    sync_id?: string
    begin_frame_id?: number
    main_frame_pipeline?: { begin_frame_id?: { sequence_number: number; source_id: number } }
    frame_reporter?: { frame_source: number; frame_sequence: number; state: string }
  }
}

interface Trace {
  events: TraceEvent[]
  lost: boolean
  sync: { syncId: string; earliest: number; latest: number }[]
}

interface Image {
  index: number
  pageFrame: number | null
  t: number
  value?: { solidRGBA?: number[] | null } | null
}

function only(events: TraceEvent[]) {
  return events.length === 1 ? events[0] : undefined
}

function rendererFrames(events: TraceEvent[]) {
  const main = events.filter(e => e.name === 'ProxyMain::BeginMainFrame' && e.ph === 'X')
  const sends = events.filter(e => e.name === 'SendBeginMainFrame')
  const reports = events.filter(e => e.name === 'PipelineReporter' && e.ph === 'b')
  return (mark: TraceEvent) => {
    const frame = only(main.filter(e => e.pid === mark.pid && e.tid === mark.tid &&
      e.ts <= mark.ts && mark.ts < e.ts + (e.dur ?? 0)))
    if (!frame) return null
    const flow = only(sends.filter(e => e.pid === mark.pid && e.ph === 'f' && e.tid === frame.tid && e.ts === frame.ts))
    if (!flow || !Number.isSafeInteger(flow.id)) return null
    const send = only(sends.filter(e => e.pid === mark.pid && e.ph === 's' && e.id === flow.id))
    if (!send) return null
    const origin = only(sends.filter(e => e.pid === mark.pid && e.tid === send.tid && e.ts === send.ts && e.ph === 'I'))
    const id = origin?.args.main_frame_pipeline?.begin_frame_id
    if (!id || !Number.isSafeInteger(id.source_id) || id.sequence_number !== frame.args.begin_frame_id) return null
    const states = []
    for (const event of reports) {
      if (event.pid !== mark.pid || event.tid !== send.tid) continue
      const report = event.args.frame_reporter
      if (report?.frame_source === id.source_id && report.frame_sequence === id.sequence_number) states.push(report.state)
    }
    return { source: id.source_id, sequence: id.sequence_number, states }
  }
}

export function compareLossTrace(trace: Trace, start: number, end: number, losses: number[],
  screencast: Image[], display: Image[]) {
  const { events, sync } = trace
  const problems: string[] = []
  if (trace.lost !== false) problems.push('Chrome did not confirm an intact trace')
  const clocks = events.filter(e => e.name === 'clock_sync')
  const aligned = ['munari-start', 'munari-end'].every((name, index) => {
    const marker = only(clocks.filter(e => e.args.sync_id === name))
    const range = sync[index]
    return range?.syncId === name && marker && range.earliest <= marker.ts && marker.ts <= range.latest
  })
  if (!aligned) problems.push('Trace clock outside the host monotonic clock brackets')
  const marks = events.filter(e => e.name.startsWith('munari-') && e.ph === 'I')
  const requests = losses.map((callbackFrame, i) => {
    const request = only(marks.filter(e => e.name === 'munari-request-' + (i + 1)))
    if (!request) problems.push('Missing loss request ' + (i + 1))
    return { requestUs: request?.ts, callbackFrame }
  })
  const feedback = events.filter(e => e.name === 'Display::FrameDisplayed' && e.ph === 'I')
    .map(e => ({ pid: e.pid, us: e.ts })).sort((a, b) => a.us - b.us)
  if (!feedback.length) problems.push('No Chrome presentation feedback')
  const lookup = rendererFrames(events)
  const frames = []
  for (let pageFrame = start; pageFrame <= end; pageFrame++) {
    const mark = only(marks.filter(e => e.name === 'munari-frame-' + pageFrame))
    const pipeline = mark ? lookup(mark) : null
    if (!pipeline?.states.length) problems.push('No unique frame flow with a report for ' + pageFrame)
    const chrome = screencast.filter(row => row.pageFrame === pageFrame).map(row => row.index)
    const images = display.filter(row => row.pageFrame === pageFrame).map(row => ({ index: row.index, us: row.t * 1000 }))
    frames.push({ pageFrame, markUs: mark?.ts, pipeline, chrome, images })
  }

  const gaps = compareGaps(frames, display, aligned ? feedback : null)
  return { aligned, requests, problems, frames, gaps }
}

function compareGaps(frames: { pageFrame: number; chrome: number[] }[], display: Image[],
  feedback: { pid: number; us: number }[] | null) {
  // Bracket each Chrome gap by display images, even if both recordings skip
  // the same frame. Viz feedback in that time window can include browser UI.
  const gaps = []
  for (let i = 0; i < frames.length; i++) {
    const first = frames[i]
    if (!first || first.chrome.length) continue
    while (frames[i + 1]?.chrome.length === 0) i++
    const last = frames[i]
    if (!last) continue
    const before = display.filter(row => row.pageFrame !== null && row.pageFrame < first.pageFrame).at(-1)
    const after = display.find(row => row.pageFrame !== null && row.pageFrame > last.pageFrame)
    const interval = feedback && before && after && before.t < after.t
      ? feedback.filter(event => before.t * 1000 <= event.us && event.us <= after.t * 1000)
      : null
    const blankImages = display.filter(row => before && after && row.t > before.t && row.t < after.t &&
      row.pageFrame === null && row.value?.solidRGBA).map(row => row.index)
    gaps.push({ first: first.pageFrame, last: last.pageFrame, before: before?.index, after: after?.index, blankImages, feedback: interval })
  }
  return gaps
}
