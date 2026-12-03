import test from 'node:test'
import assert from 'node:assert/strict'

import { createCandidateBatcher, postWebRtcSignal } from '../src/services/webrtc/signalTransport.js'
import { resolveCameraUiStatus } from '../src/services/webrtc/cameraUiState.js'
import { StudentSenderCore } from '../src/services/webrtc/studentSenderCore.js'
import { TeacherReceiverCore } from '../src/services/webrtc/teacherReceiverCore.js'
import { WebRtcLatencyTracker } from '../src/services/webrtc/latencyMetrics.js'

function createMockEcho() {
  const channels = new Map()
  return {
    channels,
    connector: { pusher: { connection: { bind() { }, unbind() { } } } },
    private(name) {
      if (!channels.has(name)) {
        const listeners = new Map()
        const subCallbacks = []
        const ch = {
          subscribed: true,
          subscription: { subscribed: true },
          listen(ev, cb) {
            if (!listeners.has(ev)) listeners.set(ev, new Set())
            listeners.get(ev).add(cb)
            return ch
          },
          stopListening(ev, cb) {
            if (cb) listeners.get(ev)?.delete(cb)
            else listeners.delete(ev)
            return ch
          },
          subscribed(cb) {
            subCallbacks.push(cb)
            cb()
            return ch
          },
          error() {
            return ch
          },
          emit(ev, payload) {
            for (const cb of listeners.get(ev) || []) cb(payload)
          },
        }
        channels.set(name, ch)
      }
      return channels.get(name)
    },
    leave(name) {
      channels.delete(name)
    },
  }
}

function createFakePeerConnection(label, sdpLength = 12400) {
  const padding = 'a=candidate:1 1 udp 2122260223 192.168.1.10 50000 typ host\r\n'.repeat(220)
  return {
    label,
    iceServers: null,
    localDescription: null,
    remoteDescription: null,
    signalingState: 'stable',
    connectionState: 'new',
    iceConnectionState: 'new',
    iceGatheringState: 'new',
    addedTracks: [],
    addedCandidates: [],
    addTrack(track) {
      this.addedTracks.push(track)
    },
    async createOffer() {
      const sdp = `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n${padding}`
      return { type: 'offer', sdp }
    },
    async createAnswer() {
      const sdp = `v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n${padding}`
      return { type: 'answer', sdp }
    },
    async setLocalDescription(desc) {
      this.localDescription = desc
      this.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable'
    },
    async setRemoteDescription(desc) {
      this.remoteDescription = desc
      this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable'
    },
    async addIceCandidate(cand) {
      this.addedCandidates.push(cand)
    },
    close() {
      this.connectionState = 'closed'
    },
  }
}

test('createCandidateBatcher groups candidate bursts and flushes immediately on demand', async () => {
  const sentBatches = []
  const batcher = createCandidateBatcher({
    flushDelayMs: 50,
    maxBatchSize: 3,
    sendBatch: async (items) => {
      sentBatches.push(items)
    },
  })

  batcher.enqueue({ candidate: '' })
  assert.equal(batcher.size(), 0)

  batcher.enqueue({ candidate: 'cand-1' })
  batcher.enqueue({ candidate: 'cand-2' })
  batcher.enqueue({ candidate: 'cand-3' })
  batcher.enqueue({ candidate: 'cand-4' })

  await batcher.flush()
  assert.equal(sentBatches.length, 2)
  assert.deepEqual(sentBatches[0].map((c) => c.candidate), ['cand-1', 'cand-2', 'cand-3'])
  assert.deepEqual(sentBatches[1].map((c) => c.candidate), ['cand-4'])
})

test('postWebRtcSignal retries 429/503 with backoff and stops immediately on 422 or invalid state', async () => {
  let calls = 0
  const retryDelays = []
  const fakeApi = {
    async post() {
      calls++
      if (calls < 3) {
        const err = new Error('Too Many Requests')
        err.response = { status: 429, headers: { 'retry-after': '0.1' } }
        throw err
      }
      return { data: { status: true } }
    },
  }

  const ok = await postWebRtcSignal(
    fakeApi,
    { type: 'candidate', data: { candidate: 'c1' } },
    {
      setTimeoutFn: (fn, ms) => {
        retryDelays.push(ms)
        fn()
        return 1
      },
      onRetry: () => { },
    }
  )

  assert.equal(ok, true)
  assert.equal(calls, 3)
  assert.deepEqual(retryDelays, [100, 100])

  let validationCalls = 0
  await assert.rejects(
    postWebRtcSignal(
      {
        async post() {
          validationCalls++
          const err = new Error('Unprocessable')
          err.response = { status: 422 }
          throw err
        },
      },
      { type: 'offer' }
    )
  )
  assert.equal(validationCalls, 1)

  let valid = true
  const aborted = await postWebRtcSignal(
    {
      async post() {
        const err = new Error('Busy')
        err.response = { status: 503 }
        throw err
      },
    },
    { type: 'candidate' },
    {
      isStillValid: () => valid,
      setTimeoutFn: (fn) => {
        valid = false
        fn()
        return 1
      },
    }
  )
  assert.equal(aborted, false)
})

test('TeacherReceiverCore preserves early candidates received while getRtcConfiguration resolves', async () => {
  const echo = createMockEcho()
  let resolveIceConfig
  const iceConfigPromise = new Promise((resolve) => {
    resolveIceConfig = resolve
  })

  let createdPc = null
  const receiver = new TeacherReceiverCore({
    echo,
    api: { async post() { return { data: { status: true } } } },
    getRtcConfiguration: () => iceConfigPromise,
    createPeerConnection: () => {
      createdPc = createFakePeerConnection('receiver-early-cand')
      return createdPc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => { },
  })

  receiver.setPhienId(900)
  receiver.watchStudent(101, { attemptStarted: true })

  const channel = echo.channels.get('exam-monitor.900.student.101')
  const validOfferSdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n'
  const offerPromise = receiver.handleStudentSignal(101, {
    senderRole: 'student',
    type: 'offer',
    data: { type: 'offer', sdp: validOfferSdp },
  })

  // Candidate burst arrives while setupPeerConnection awaits getRtcConfiguration()
  await receiver.handleStudentSignal(101, {
    senderRole: 'student',
    type: 'candidates',
    data: [
      { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 50001 typ host', sdpMid: '0', sdpMLineIndex: 0 },
      { candidate: 'candidate:2 1 udp 1686052607 203.0.113.5 50002 typ srflx', sdpMid: '0', sdpMLineIndex: 0 },
    ],
  })

  resolveIceConfig({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
  await offerPromise

  assert.ok(createdPc)
  assert.equal(createdPc.addedCandidates.length, 2)
  assert.equal(createdPc.addedCandidates[0].candidate.includes('50001'), true)
  assert.equal(createdPc.addedCandidates[1].candidate.includes('50002'), true)
  receiver.stopAll()
})

test('attemptStarted=false yields not_started without disconnected spam; camera_ready transitions cleanly across all 8 UI states', () => {
  const echo = createMockEcho()
  let timerCb = null
  const receiver = new TeacherReceiverCore({
    echo,
    api: { async post() { return { data: { status: true } } } },
    getRtcConfiguration: async () => ({ iceServers: [] }),
    setTimeoutFn: (cb) => {
      timerCb = cb
      return 77
    },
    clearTimeoutFn: () => { },
  })

  const states = []
  receiver.setPhienId(901)
  receiver.watchStudent(202, {
    attemptStarted: false,
    onStateChange: (s) => states.push(s),
  })

  // Initial retry timer expires while student has NOT started -> stays not_started, never disconnected
  timerCb?.()
  assert.equal(states.at(-1), 'not_started')
  assert.equal(states.includes('disconnected'), false)

  // Camera ready flips attemptStarted and emits camera_ready before connecting
  void receiver.handleStudentSignal(202, {
    senderRole: 'student',
    type: 'camera_ready',
    data: null,
  })
  assert.equal(states.includes('camera_ready'), true)
  receiver.stopAll()

  // Full 8 UI state resolution matrix
  assert.equal(resolveCameraUiStatus({ attemptStarted: false, peerState: 'waiting' }), 'not_started')
  assert.equal(resolveCameraUiStatus({ attemptStarted: false, peerState: 'connecting', hasTimedOut: true }), 'not_started')
  assert.equal(resolveCameraUiStatus({ attemptStarted: true, peerState: 'waiting' }), 'waiting')
  assert.equal(resolveCameraUiStatus({ attemptStarted: true, peerState: 'camera_ready' }), 'camera_ready')
  assert.equal(resolveCameraUiStatus({ attemptStarted: true, peerState: 'connecting' }), 'connecting')
  assert.equal(resolveCameraUiStatus({ attemptStarted: true, peerState: 'recovering' }), 'recovering')
  assert.equal(resolveCameraUiStatus({
    attemptStarted: true,
    peerState: 'connected',
    hasLiveTrack: true,
    hasUnmutedTrack: true,
    hasVideoPlayback: true,
  }), 'connected')
  assert.equal(resolveCameraUiStatus({ attemptStarted: true, peerState: 'connecting', hasTimedOut: true }), 'disconnected')
  assert.equal(resolveCameraUiStatus({ attemptStarted: true, peerState: 'camera_stopped' }), 'camera_stopped')
})

test('End-to-end >12KB SDP Offer/Answer + batched ICE candidates connect and clean up cleanly across 40 students', async () => {
  const echo = createMockEcho()
  const latency = new WebRtcLatencyTracker({ dev: false })
  let senderPc = null
  let receiverPc = null

  const studentSignals = []
  const teacherSignals = []

  const sender = new StudentSenderCore({
    echo,
    latencyTracker: latency,
    api: {
      async post(_url, body) {
        studentSignals.push(body)
        if (body.type === 'camera_ready' || body.type === 'offer' || body.type === 'candidate' || body.type === 'candidates') {
          await receiver.handleStudentSignal(body.sinhVienId, {
            senderRole: 'student',
            type: body.type,
            data: body.data,
          })
        }
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }),
    createPeerConnection: () => {
      senderPc = createFakePeerConnection('student-large-sdp', 12450)
      return senderPc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => { },
  })

  const receiver = new TeacherReceiverCore({
    echo,
    latencyTracker: latency,
    api: {
      async post(_url, body) {
        teacherSignals.push(body)
        if (body.sinhVienId === 301) {
          await sender.handleTeacherSignal({ type: body.type, data: body.data })
        }
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }),
    createPeerConnection: () => {
      receiverPc = createFakePeerConnection('receiver-large-sdp', 12450)
      return receiverPc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    createMediaStream: (tracks) => ({ tracks }),
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => { },
  })

  const fakeTrack = { id: 'cam-1', label: 'Fake Camera', readyState: 'live' }
  const fakeStream = { getVideoTracks: () => [fakeTrack] }

  receiver.setPhienId(902)
  receiver.watchStudent(301, { attemptStarted: true })
  await sender.init(902, 301, fakeStream)
  for (let i = 0; i < 15 && (!senderPc || !receiverPc); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  await sender.offerQueue

  // Emit batched ICE candidates before gathering complete
  senderPc.onicecandidate({ candidate: { candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 60001 typ host', sdpMid: '0', sdpMLineIndex: 0 } })
  senderPc.onicecandidate({ candidate: { candidate: 'candidate:2 1 udp 2122260223 127.0.0.1 60002 typ host', sdpMid: '0', sdpMLineIndex: 0 } })
  senderPc.iceGatheringState = 'complete'
  senderPc.onicegatheringstatechange()
  await sender.candidateBatcher.flush()

  const offerSignal = studentSignals.find((s) => s.type === 'offer')
  const answerSignal = teacherSignals.find((s) => s.type === 'answer')
  const batchedCandSignal = studentSignals.find((s) => s.type === 'candidates')

  assert.ok(offerSignal && offerSignal.data.sdp.length > 12000)
  assert.ok(answerSignal && answerSignal.data.sdp.length > 12000)
  assert.ok(batchedCandSignal && batchedCandSignal.data.length === 2)
  assert.equal(receiverPc.addedCandidates.length, 2)

  // Verify 40-student pagination lifecycle (TC-18 scale simulation)
  for (let id = 1001; id <= 1040; id++) {
    receiver.watchStudent(id, { attemptStarted: id % 2 === 0 })
  }
  assert.equal(receiver.connections.size, 41)
  for (let id = 1001; id <= 1012; id++) {
    receiver.stopWatching(id)
  }
  assert.equal(receiver.connections.size, 29)

  sender.disconnect()
  receiver.stopAll()
  assert.equal(receiver.connections.size, 0)
  assert.equal(sender.peerConnection, null)
})

test('Cross-network regression guard: slow Answer (>1500ms) and initial request_offer retries do not destroy PeerConnection', async () => {
  const echo = createMockEcho()
  let senderNow = 1000
  const senderSignals = []
  const teacherSignals = []
  const createdSenderPcs = []
  let retryTimers = []

  const sender = new StudentSenderCore({
    echo,
    api: {
      async post(_url, body) {
        senderSignals.push(body)
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }),
    createPeerConnection: () => {
      const pc = createFakePeerConnection('sender-slow-net')
      createdSenderPcs.push(pc)
      return pc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    nowMs: () => senderNow,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  })

  const receiver = new TeacherReceiverCore({
    echo,
    api: {
      async post(_url, body) {
        teacherSignals.push(body)
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }),
    createPeerConnection: () => createFakePeerConnection('receiver-slow-net'),
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    setTimeoutFn: (cb) => {
      retryTimers.push(cb)
      return retryTimers.length
    },
    clearTimeoutFn: () => {},
  })

  receiver.setPhienId(903)
  receiver.watchStudent(401, { attemptStarted: true })
  assert.equal(teacherSignals.at(-1).type, 'request_offer')
  assert.equal(teacherSignals.at(-1).data, null)

  // Retry timer fires after 5s without breaking initial handshake -> must keep restart falsy
  const firstTimer = retryTimers.shift()
  firstTimer?.()
  assert.equal(teacherSignals.length, 2)
  assert.equal(teacherSignals.at(-1).data, null)

  // Student initiates Offer #1; after 3000ms (> old 1500ms) second request_offer arrives before Answer
  const fakeStream = { getVideoTracks: () => [{ id: 'cam', readyState: 'live' }] }
  await sender.init(903, 401, fakeStream)
  await sender.handleTeacherSignal({ type: 'request_offer', data: null })
  assert.equal(createdSenderPcs.length, 1)

  senderNow += 3000
  await sender.handleTeacherSignal({ type: 'request_offer', data: null })
  assert.equal(createdSenderPcs.length, 1, 'Must keep the same PeerConnection while awaiting slow Answer')
  assert.equal(senderSignals.filter((s) => s.type === 'offer').length, 2)

  // Valid Offer received even when attemptStarted was initially false promotes attemptStarted=true
  receiver.watchStudent(402, { attemptStarted: false })
  await receiver.handleStudentSignal(402, {
    senderRole: 'student',
    type: 'offer',
    data: {
      type: 'offer',
      sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n',
    },
  })
  assert.equal(receiver.connections.get(402).attemptStarted, true)

  sender.disconnect()
  receiver.stopAll()
})

