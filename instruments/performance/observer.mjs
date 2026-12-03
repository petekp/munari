// Performance observer — served-module hooks outside the package.
// Revisions share workload and dependencies; hashes identify source changes.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { diagnosticsPatches, observerPatches } from './sourcePatches.mjs'

export function performanceObserver(root, commit, loadedSources, routeTiming = true, baselineDirectory = null, captureStages = false, captureStorage = null, captureDiagnostics = false) {
  const modulePath = id => path.relative(root, id.split('?')[0]).replaceAll(path.sep, '/')
  const owned = file => /^packages\/(core|react)\/src\/[\w./-]+\.(tsx?|css)$/.test(file) && !file.includes('..')
  const labFile = file => /^apps\/lab\/src\/[\w./-]+\.(tsx?|css)$/.test(file) && !file.includes('..')
  const measuredFile=file=>owned(file)||file.startsWith('apps/lab/src/')
  const baselineLab=baselineDirectory&&existsSync(path.join(baselineDirectory,'apps/lab/src'))
  const recordSource = (file, source) => {
    if (!measuredFile(file)) return
    const hash = createHash('sha256').update(source).digest('hex')
    if (loadedSources[file]) assert.equal(loadedSources[file], hash, `Source changed: ${file}`)
    loadedSources[file] = hash
  }
  const patches = sourcePatchPlugin(
    'munari-performance-observer',
    [...diagnosticsPatches, ...observerPatches],
    () => ({ routeTiming, captureStages, captureStorage, captureDiagnostics }),
  )
  return {
    ...patches,
    load(id) {
      const file = modulePath(id)
      if (baselineDirectory&&(owned(file)||baselineLab&&labFile(file))) {
        const source=readFileSync(path.join(baselineDirectory, file), 'utf8')
        return new URLSearchParams(id.split('?')[1]??'').has('raw')?`export default ${JSON.stringify(source)};`:source
      }
      if (!commit || !(owned(file)||labFile(file))) return null
      const source=execFileSync('git', ['show', `${commit}:${file}`], { cwd: root, encoding: 'utf8' })
      return new URLSearchParams(id.split('?')[1]??'').has('raw')?`export default ${JSON.stringify(source)};`:source
    },
    transform(source, id) {
      if (new URLSearchParams(id.split('?')[1] ?? '').has('raw')) return null
      recordSource(modulePath(id), source)
      return patches.transform(source, id)
    },
  }
}

export function installObserver({ detailedFrames = false } = {}) {
  const observer = {
    sources: new Map(), events: [], gaps: [], totals:{preparedInputText:0,inputBlankDecode:0,fullBackgroundPreparation:0,fullBackgroundComposite:0,backgroundPixelBytes:0}, active: false, lastFrame: null, timingObservers:[], timingSupport:[],
    record(kind, values) {
      if(['preparedInputText','inputBlankDecode','fullBackgroundPreparation','fullBackgroundComposite'].includes(kind))this.totals[kind]++
      if(kind==='fullBackgroundComposite')this.totals.backgroundPixelBytes=Math.max(this.totals.backgroundPixelBytes,values.pixelBytes)
      if (this.active) this.events.push({kind,t:performance.now(),...values})
    },
    identityFor(element) {
      const source=[...this.sources.values()].find(entry=>entry.source.element===element||entry.source.element.contains(element))?.source
      return {sourceId:source?.sourceId??null,read:source?source.nextRead()-1:null}
    },
    beginCapture(element) {
      const source=[...this.sources.values()].find(entry=>entry.source.element===element)?.source
      this.captureSequence=(this.captureSequence??0)+1
      return {id:this.captureSequence,sourceId:source?.sourceId??null,read:source?source.nextRead()-1:null,started:performance.now()}
    },
    stage(capture,stage,ms) { this.record('captureStage',{captureId:capture.id,sourceId:capture.sourceId,read:capture.read,stage,ms}) },
    recordTiming(entry) {
      if(!this.active||entry.startTime<this.started)return
      const data=entry.toJSON()
      if(entry.entryType==='long-animation-frame')data.scripts=Array.from(entry.scripts,script=>script.toJSON())
      this.record('browserTiming',data)
    },
    clockAnchor(boundary) {
      const name=`munari-perf-phase-${this.phaseSequence}-${boundary}`
      const mark=performance.mark(name)
      this.clockAnchors.push({name,performanceTime:mark.startTime})
    },
    start() {
      this.events=[];this.gaps=[];this.lastFrame=null;this.active=true;this.started=performance.now()
      if(detailedFrames) {
        this.frameWindows=[];this.clockAnchors=[];this.lastCallbackTime=null
        this.phaseSequence=(this.phaseSequence??0)+1
        this.clockAnchor('start')
      }
    },
    stop() {
      if(detailedFrames)this.clockAnchor('end')
      for (const observer of this.timingObservers) for (const entry of observer.takeRecords()) this.recordTiming(entry)
      this.active=false
      const result={events:this.events,gaps:this.gaps,phaseStartedAt:this.started,elapsedMs:performance.now()-this.started,timingSupport:this.timingSupport,totals:{...this.totals}}
      if(detailedFrames) {
        result.frameWindows=this.frameWindows
        result.clockAnchors=this.clockAnchors
        result.timeOrigin=performance.timeOrigin
      }
      return result
    },
  }
  window.__munariPerf = observer
  for (const type of ['event','long-animation-frame']) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue
    const timingObserver=new PerformanceObserver(list=>{
      for (const entry of list.getEntries()) observer.recordTiming(entry)
    })
    timingObserver.observe(type==='event'?{type,durationThreshold:16}:{type})
    observer.timingSupport.push(type)
    observer.timingObservers.push(timingObserver)
  }
  const frame = t => {
    if (observer.active) {
      if(detailedFrames) {
        const callbackTime=performance.now()
        if(observer.lastFrame!==null)observer.frameWindows.push({start:observer.lastFrame,end:t,durationMs:t-observer.lastFrame,callbackStart:observer.lastCallbackTime,callbackEnd:callbackTime})
        observer.lastCallbackTime=callbackTime
      }
      if (observer.lastFrame !== null) observer.gaps.push(t-observer.lastFrame)
      observer.lastFrame=t
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
