// Film context-loss verdict — what film-window.mjs requires of the leg that
// loses the renderer's GPU device while it has presentation authority.
//
// The law: the revoke follows the show of the same token, no receipt or
// presentation follows the revoke, every sample taken after it shows the
// native film, and at least one image after it matches the source picture.
// An image counts as after the revoke when the page sampled its frame after
// the revoke, the order the old gate read from Date.now().
//
// film-window.mjs owns the recordings and the other verdicts; this module
// reads the context-loss leg only.

function probesOf(evidence, phase) {
  const probes = evidence.probes.filter((probe) => probe.phase === phase)
  const required = probes.find((probe) => probe.type === 'require')
  const ofToken = (type) => probes.find((probe) => probe.type === type && probe.token === required?.token)
  const revoked = ofToken('revoke')
  const staleAfterRevoke = revoked
    ? probes.filter(
        (probe) =>
          probe.seq > revoked.seq &&
          (probe.type === 'receipt' || probe.type === 'accept' || probe.type === 'present'),
      )
    : []
  return { required, presented: ofToken('present'), shown: ofToken('show'), revoked, staleAfterRevoke }
}

function judgeNativeFrames(frames, visualErrorMax, darkMax, checkPixels) {
  const matches = (frame) => frame.sourceError <= visualErrorMax && frame.dark <= darkMax
  const firstMatch = frames.findIndex(matches)
  const exceeds = (frame) => frame.sourceError > visualErrorMax || frame.dark > darkMax
  const regressed = firstMatch < 0 ? [] : frames.slice(firstMatch).filter(exceeds)
  return {
    bad: frames.filter((frame) => !Number.isFinite(frame.sourceError) || !Number.isFinite(frame.dark) || exceeds(frame)),
    firstMatch,
    regressed,
    pixelsPassed: !checkPixels || (frames.every((frame) => frame.dark <= darkMax) && regressed.length === 0),
  }
}

/** Judges the context-loss leg; `checkPixels` adds the no-regression check of the context gate. */
export function judgeContextLoss({ evidence, contextLoss, measuredScreens, visualErrorMax, darkMax, checkPixels }) {
  const { required, presented, shown, revoked, staleAfterRevoke } = probesOf(evidence, contextLoss.phase)
  const traceAfterRevoke = revoked
    ? evidence.trace.filter((row) => row.phase === contextLoss.phase && row.pageTime >= revoked.pageTime)
    : []
  const framesSampledAfterRevoke = new Set(traceAfterRevoke.map((row) => row.frameTime))
  const nativeFrames = measuredScreens.filter(
    (frame) => frame.phase === contextLoss.phase && framesSampledAfterRevoke.has(frame.frameTime) && !frame.state.away,
  )
  const native = judgeNativeFrames(nativeFrames, visualErrorMax, darkMax, checkPixels)
  const protocolPassed =
    Boolean(required && presented && shown && revoked) &&
    shown.seq < revoked.seq &&
    revoked.reason === 'renderer-lost' &&
    staleAfterRevoke.length === 0
  const passed =
    contextLoss.supported &&
    protocolPassed &&
    contextLoss.end - contextLoss.start < 1000 &&
    traceAfterRevoke.length > 0 &&
    traceAfterRevoke.every((row) => !row.away && !row.filled && !row.frozen) &&
    nativeFrames.length >= 1 &&
    native.firstMatch >= 0 &&
    native.pixelsPassed
  const seqOf = (probe) => probe?.seq ?? null
  const problem = passed
    ? null
    : `context-loss fallback failed: ${JSON.stringify({
        supported: contextLoss.supported,
        durationMs: contextLoss.end - contextLoss.start,
        required: seqOf(required),
        presented: seqOf(presented),
        shown: seqOf(shown),
        revoked: seqOf(revoked),
        traceAfterRevoke: traceAfterRevoke.length,
        nativeFrames: nativeFrames.length,
        badContextFrames: native.bad.length,
        firstMatchingNativeFrame: native.firstMatch,
        regressedNativeFrames: native.regressed.length,
        contextErrors: nativeFrames.map((frame) => Number(frame.sourceError.toFixed(1))),
        contextDark: nativeFrames.map((frame) => Number((frame.dark * 100).toFixed(0))),
        staleAfterRevoke: staleAfterRevoke.length,
      })}`
  return { passed, problem, nativeFrames: nativeFrames.length }
}
