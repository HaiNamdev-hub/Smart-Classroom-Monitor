function nowTimestamp() {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now()
  }
  return Date.now()
}

function isDevRuntime() {
  try {
    return Boolean(import.meta?.env?.DEV)
  } catch {
    return false
  }
}

export class WebRtcLatencyTracker {
  constructor({ nowFn = nowTimestamp, dev = isDevRuntime() } = {}) {
    this.nowFn = nowFn
    this.dev = dev
    this.records = new Map()
  }

  ensureRecord(key) {
    const k = String(key ?? 'default')
    let record = this.records.get(k)
    if (!record) {
      record = {
        key: k,
        milestones: {},
        durationsMs: {},
        loggedFirstFrame: false,
      }
      this.records.set(k, record)
    }
    return record
  }

  reset(key) {
    this.records.delete(String(key ?? 'default'))
  }

  mark(key, milestone, { overwrite = true } = {}) {
    if (!milestone) return null
    const record = this.ensureRecord(key)
    if (!overwrite && record.milestones[milestone] !== undefined) {
      return record.milestones[milestone]
    }
    const ts = Number(this.nowFn().toFixed(2))
    record.milestones[milestone] = ts
    if (milestone === 'first_video_frame_rendered') {
      this.computeDurations(record)
      if (!record.loggedFirstFrame) {
        record.loggedFirstFrame = true
        this.publishSnapshot()
        if (this.dev) {
          console.debug('[WebRTC Latency]', record.key, record.durationsMs)
        }
      }
    } else {
      this.computeDurations(record)
      this.publishSnapshot()
    }
    return ts
  }

  diff(milestones, startName, endName) {
    const start = milestones[startName]
    const end = milestones[endName]
    if (typeof start !== 'number' || typeof end !== 'number') return null
    return Number(Math.max(0, end - start).toFixed(2))
  }

  computeDurations(record) {
    const m = record.milestones
    record.durationsMs = {
      streamReadyToSenderInit: this.diff(m, 'camera_stream_ready', 'student_sender_init'),
      senderInitToCameraReadySent: this.diff(m, 'student_sender_init', 'camera_ready_sent'),
      cameraReadySignalDelay: this.diff(m, 'camera_ready_sent', 'camera_ready_received'),
      cameraReadyToOfferAnswer: this.diff(m, 'camera_ready_received', 'offer_answer_completed'),
      offerAnswerToConnected: this.diff(m, 'offer_answer_completed', 'peer_connection_connected'),
      connectedToFirstFrame: this.diff(m, 'peer_connection_connected', 'first_video_frame_rendered'),
      cameraReadySentToFirstFrame: this.diff(m, 'camera_ready_sent', 'first_video_frame_rendered'),
      cameraReadyReceivedToFirstFrame: this.diff(m, 'camera_ready_received', 'first_video_frame_rendered'),
      streamReadyToFirstFrame: this.diff(m, 'camera_stream_ready', 'first_video_frame_rendered'),
    }
  }

  getRecord(key) {
    return this.records.get(String(key ?? 'default')) || null
  }

  getSummary() {
    const summary = {}
    for (const [key, record] of this.records.entries()) {
      summary[key] = {
        milestones: { ...record.milestones },
        durationsMs: { ...record.durationsMs },
      }
    }
    return summary
  }

  publishSnapshot() {
    if (typeof globalThis.window !== 'undefined') {
      globalThis.window.__WEBRTC_LATENCY_METRICS__ = this.getSummary()
    }
  }
}

const latencyTracker = new WebRtcLatencyTracker()
export default latencyTracker
