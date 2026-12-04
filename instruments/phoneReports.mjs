// Phone reports — repeated revisions are acknowledged, and older revisions
// cannot replace saved results when either private test server restarts.

import assert from 'node:assert/strict'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

function savedRevision(file, trip) {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(saved.trip, trip)
    assert.ok(Number.isSafeInteger(saved.seq) && saved.seq > 0)
    return saved.seq
  } catch (error) {
    if (error.code === 'ENOENT') return 0
    throw error
  }
}

export function phoneReportReceiver({ directory, maxBytes, startupLog, savedLog }) {
  const revisions = new Map()
  return async (req, res, next) => {
    if (req.method !== 'POST' || (req.url !== '/startup' && req.url !== '/result')) return next()
    try {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > maxBytes) return res.writeHead(413).end()
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks)
      const data = JSON.parse(body.toString('utf8'))
      const agent = req.headers['user-agent']
      if (req.url === '/startup') {
        console.log(JSON.stringify(startupLog(data, agent)))
      } else {
        assert.match(data.trip, /^[0-9a-f-]{36}$/i)
        assert.ok(Number.isSafeInteger(data.seq) && data.seq > 0)
        const file = path.join(directory, data.trip + '.json')
        let previous = revisions.get(data.trip)
        if (previous === undefined) {
          previous = savedRevision(file, data.trip)
          revisions.set(data.trip, previous)
        }
        if (data.seq < previous) return res.writeHead(409).end()
        if (data.seq > previous) {
          writeFileSync(file + '.pending', body, { mode: 0o600 })
          renameSync(file + '.pending', file)
          revisions.set(data.trip, data.seq)
          console.log(JSON.stringify(savedLog(data, agent, file)))
        }
      }
      res.writeHead(204).end()
    } catch {
      res.writeHead(400).end()
    }
  }
}
