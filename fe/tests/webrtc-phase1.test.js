import test from 'node:test'
import assert from 'node:assert/strict'
import { StudentSenderCore } from '../src/services/webrtc/studentSenderCore.js'
import { TeacherReceiverCore } from '../src/services/webrtc/teacherReceiverCore.js'
import { resolveCameraUiStatus } from '../src/services/webrtc/cameraUiState.js'
import { WebRtcLatencyTracker } from '../src/services/webrtc/latencyMetrics.js'

function createFakeTimers() {
  let nextId = 1
  const timers = new Map()
  return {
    setTimeoutFn(fn, delay) {
      const id = nextId++
      timers.set(id, { fn, delay })
      return id
    },
    clearTimeoutFn(id) {
      timers.delete(id)
    },
    runAllOneStep() {
      const batch = [...timers.entries()]
      timers.clear()
      for (const [, entry] of batch) {
        entry.fn()
      }
    },
    get pendingCount() {
      return timers.size
    },
    pendingDelays() {
      return [...timers.values()].map((t) => t.delay)
    },
  }
}

function createFakeEcho() {
  const channels = new Map()
  const pusherListeners = { connected: new Set(), disconnected: new Set() }

  return {
    connector: {
      pusher: {
        connection: {
          bind(event, cb) {
            pusherListeners[event]?.add(cb)
          },
          unbind(event, cb) {
            pusherListeners[event]?.delete(cb)
          },
          emit(event) {
            for (const cb of [...(pusherListeners[event] || [])]) cb()
          },
          listenerCount(event) {
            return pusherListeners[event]?.size || 0
          },
        },
      },
    },
    private(name) {
      if (channels.has(name)) return channels.get(name)
      const listeners = new Map()
      const subCallbacks = []
      const errCallbacks = []
      const ch = {
        name,
        subscribedFlag: false,
        subscription: { subscribed: false },
        listen(event, cb) {
          if (!listeners.has(event)) listeners.set(event, new Set())
          listeners.get(event).add(cb)
          return ch
        },
        stopListening(event, cb) {
          if (!listeners.has(event)) return ch
          if (cb) listeners.get(event).delete(cb)
          else listeners.get(event).clear()
          return ch
        },
        subscribed(cb) {
          subCallbacks.push(cb)
          return ch
        },
        error(cb) {
          errCallbacks.push(cb)
          return ch
        },
        triggerSubscribed() {
          ch.subscribedFlag = true
          ch.subscription.subscribed = true
          for (const cb of [...subCallbacks]) cb()
        },
        emitEvent(event, payload) {
          for (const cb of [...(listeners.get(event) || [])]) cb(payload)
        },
        listenerCount(event) {
          return listeners.get(event)?.size || 0
        },
        subscribedCallbackCount() {
          return subCallbacks.length
        },
      }
      channels.set(name, ch)
      return ch
    },
    leave(name) {
      channels.delete(name)
    },
    getChannel(name) {
      return channels.get(name)
    },
  }
}

let sdpCounter = 0
function createFakePeerConnection() {
  const instanceId = ++sdpCounter
  const pc = {
    instanceId,
    connectionState: 'new',
    iceConnectionState: 'new',
    signalingState: 'stable',
    localDescription: null,
    remoteDescription: null,
    tracksAdded: [],
    candidatesAdded: [],
    closed: false,
    onicecandidate: null,
    ontrack: null,
    onconnectionstatechange: null,
    oniceconnectionstatechange: null,
    addTrack(track, stream) {
      pc.tracksAdded.push({ track, stream })
    },
    async createOffer() {
      return {
        type: 'offer',
        sdp: `v=0\r\no=- ${instanceId} 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n`,
      }
    },
    async createAnswer() {
      return {
        type: 'answer',
        sdp: `v=0\r\no=- ${instanceId} 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n`,
      }
    },
    async setLocalDescription(desc) {
      pc.localDescription = { ...desc, toJSON: () => ({ type: desc.type, sdp: desc.sdp }) }
      pc.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable'
      if (desc.type === 'offer') pc.connectionState = 'connecting'
    },
    async setRemoteDescription(desc) {
      pc.remoteDescription = desc
      pc.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable'
      if (desc.type === 'offer' && pc.ontrack) {
        pc.ontrack({ track: { id: 'vid1', readyState: 'live', muted: false }, streams: [{ id: 's1', getVideoTracks: () => [{ id: 'vid1', readyState: 'live', muted: false }] }] })
      }
    },
    async addIceCandidate(cand) {
      pc.candidatesAdded.push(cand)
    },
    close() {
      pc.closed = true
      pc.connectionState = 'closed'
    },
    setStates({ connectionState, iceConnectionState }) {
      if (connectionState) pc.connectionState = connectionState
      if (iceConnectionState) pc.iceConnectionState = iceConnectionState
      pc.onconnectionstatechange?.()
    },
  }
  return pc
}

function createFakeStream(live = true) {
  const track = { id: 'cam-1', label: 'Webcam', readyState: live ? 'live' : 'ended' }
  return {
    id: 'stream-1',
    getVideoTracks: () => [track],
  }
}

test('RC-5: stopWatching removes .webrtc.signal listener without removing violation/protection alerts', () => {
  const echo = createFakeEcho()
  const alerts = []
  const receiver = new TeacherReceiverCore({
    echo,
    api: { post: async () => ({ status: true }) },
    getRtcConfiguration: async () => ({ iceServers: [], turnConfigured: false }),
    createPeerConnection: createFakePeerConnection,
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    createMediaStream: (t) => ({ getVideoTracks: () => t }),
  })

  receiver.setPhienId(10)
  receiver.watchSessionAlerts([101, 102], (ev) => alerts.push(ev))

  const chName = 'exam-monitor.10.student.101'
  const ch = echo.getChannel(chName)

  // Lặp lại mount/unmount (chuyển trang / lọc 5 lần)
  for (let i = 0; i < 5; i++) {
    receiver.watchStudent(101, { onTrack: () => {}, onStateChange: () => {} })
    assert.equal(ch.listenerCount('.webrtc.signal'), 1)
    assert.equal(ch.subscribedCallbackCount(), 1)
    receiver.stopWatching(101)
    assert.equal(ch.listenerCount('.webrtc.signal'), 0)
  }

  // Listener cảnh báo vi phạm & bảo vệ vẫn còn nguyên vẹn
  assert.equal(ch.listenerCount('.exam.violation'), 1)
  assert.equal(ch.listenerCount('.exam.protection-alert'), 1)

  ch.emitEvent('.exam.violation', { phienId: 10, sinhVienId: 101, loaiCanhBao: 'phat_hien_dien_thoai' })
  ch.emitEvent('.exam.protection-alert', { phienId: 10, sinhVienId: 101, loaiSuKien: 'SCREENSHOT_SHORTCUT_DETECTED' })
  assert.equal(alerts.length, 2)
  assert.equal(alerts[0].loaiCanhBao, 'phat_hien_dien_thoai')
  assert.equal(alerts[1].loaiSuKien, 'SCREENSHOT_SHORTCUT_DETECTED')

  receiver.stopAll()
  assert.equal(echo.connector.pusher.connection.listenerCount('connected'), 0)
})

test('RC-3: TeacherReceiver accepts resent Offer after retry/recovery instead of deadlocking on seenOfferChecksums', async () => {
  const echo = createFakeEcho()
  const timers = createFakeTimers()
  const postedSignals = []
  let now = 1000
  const pcsCreated = []

  const receiver = new TeacherReceiverCore({
    echo,
    api: {
      post: async (_url, body) => {
        postedSignals.push(body)
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [], turnConfigured: false }),
    createPeerConnection: (cfg) => {
      const pc = createFakePeerConnection(cfg)
      pcsCreated.push(pc)
      return pc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    createMediaStream: (t) => ({ getVideoTracks: () => t }),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    nowMs: () => now,
  })

  const states = []
  receiver.setPhienId(5)
  receiver.watchStudent(201, {
    onTrack: () => {},
    onStateChange: (s) => states.push(s),
  })

  const ch = echo.getChannel('exam-monitor.5.student.201')
  ch.triggerSubscribed()

  const sameOffer = {
    type: 'offer',
    sdp: 'v=0\r\no=- 9999 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n',
  }

  // Offer #1 tới -> Teacher tạo Answer #1
  await receiver.handleStudentSignal(201, { senderRole: 'student', type: 'offer', data: sameOffer })
  assert.equal(pcsCreated.length, 1)
  assert.equal(postedSignals.filter((s) => s.type === 'answer').length, 1)

  // Giả sử burst trùng chỉ 200ms sau khi đã gửi Answer -> bỏ qua hợp lệ
  now += 200
  await receiver.handleStudentSignal(201, { senderRole: 'student', type: 'offer', data: sameOffer })
  assert.equal(pcsCreated.length, 1)

  // 2000ms trôi qua (Answer bị mất, ICE chưa connected) -> SV gửi lại Offer / retry
  now += 2000
  await receiver.handleStudentSignal(201, { senderRole: 'student', type: 'offer', data: sameOffer })
  assert.equal(pcsCreated.length, 2)
  assert.equal(postedSignals.filter((s) => s.type === 'answer').length, 2)

  // Hoặc sau khi P2P failed -> recovering (chưa báo disconnected ngay) -> retry -> chấp nhận Offer mới
  pcsCreated[1].setStates({ connectionState: 'failed', iceConnectionState: 'failed' })
  assert.equal(states.at(-1), 'recovering')
  timers.runAllOneStep()
  assert.equal(postedSignals.filter((s) => s.type === 'request_offer' && s.data?.restart === true).length, 1)

  await receiver.handleStudentSignal(201, { senderRole: 'student', type: 'offer', data: sameOffer })
  assert.equal(pcsCreated.length, 3)

  receiver.stopAll()
})

test('RC-3: StudentSender creates fresh Offer when Lecturer refreshes page while SV was connected and recovers on WS reconnect', async () => {
  const echo = createFakeEcho()
  const timers = createFakeTimers()
  let now = 5000
  const sent = []
  const pcs = []

  const sender = new StudentSenderCore({
    echo,
    api: {
      post: async (_url, body) => {
        sent.push(body)
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [], turnConfigured: false }),
    createPeerConnection: () => {
      const pc = createFakePeerConnection()
      pcs.push(pc)
      return pc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    nowMs: () => now,
  })

  await sender.init(9, 301, createFakeStream(true))
  const ch = echo.getChannel('exam-monitor.9.student.301')
  ch.triggerSubscribed()
  await new Promise((r) => setImmediate(r))
  assert.equal(sent.filter((s) => s.type === 'camera_ready').length, 1)

  // Giảng viên yêu cầu Offer -> SV tạo Offer #1
  await sender.handleTeacherSignal({ type: 'request_offer', data: null })
  assert.equal(pcs.length, 1)
  assert.equal(sent.filter((s) => s.type === 'offer').length, 1)

  // request_offer trùng trong vòng 300ms khi vừa gửi Offer -> không phá PC hiện tại
  now += 300
  await sender.handleTeacherSignal({ type: 'request_offer', data: null })
  assert.equal(pcs.length, 1)

  // Giả lập Answer tới và P2P connected
  await sender.handleAnswer({
    type: 'answer',
    sdp: 'v=0\r\no=- 888 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n',
  })
  pcs[0].setStates({ connectionState: 'connected', iceConnectionState: 'connected' })
  assert.equal(sender.connected, true)

  // Giảng viên F5 trang -> request_offer mới (thậm chí restart=false) khi SV vẫn đang connected tab cũ
  await sender.handleTeacherSignal({ type: 'request_offer', data: null })
  assert.equal(pcs.length, 2)
  assert.equal(pcs[0].closed, true)
  assert.equal(sent.filter((s) => s.type === 'offer').length, 2)

  // Giả lập mất mạng tạm thời -> WebSocket disconnect rồi reconnect -> tự gửi lại camera_ready
  pcs[1].setStates({ connectionState: 'disconnected', iceConnectionState: 'disconnected' })
  echo.connector.pusher.connection.emit('disconnected')
  echo.connector.pusher.connection.emit('connected')
  await new Promise((r) => setImmediate(r))
  assert.equal(sent.filter((s) => s.type === 'camera_ready').length, 2)

  sender.disconnect()
})

test('RC-4: resolveCameraUiStatus requires playback evidence and distinguishes connecting, recovering, and disconnected', () => {
  assert.equal(resolveCameraUiStatus({ peerState: 'waiting' }), 'waiting')
  assert.equal(resolveCameraUiStatus({ peerState: 'connecting', hasTimedOut: false }), 'connecting')
  assert.equal(resolveCameraUiStatus({ peerState: 'recovering', hasTimedOut: false }), 'recovering')

  // Peer đã connected nhưng video track chưa unmute / chưa có playback evidence -> KHÔNG được báo connected
  assert.equal(
    resolveCameraUiStatus({
      peerState: 'connected',
      hasLiveTrack: true,
      hasUnmutedTrack: false,
      hasVideoPlayback: false,
    }),
    'connecting'
  )

  // Track bị mute tạm thời sau khi đã từng playback -> recovering chứ không cắt ngang
  assert.equal(
    resolveCameraUiStatus({
      peerState: 'connected',
      hasLiveTrack: true,
      hasUnmutedTrack: false,
      hasVideoPlayback: true,
    }),
    'recovering'
  )

  // Đủ cả peer connected + track live + unmuted + playback evidence -> connected (TRỰC TIẾP)
  assert.equal(
    resolveCameraUiStatus({
      peerState: 'connected',
      hasLiveTrack: true,
      hasUnmutedTrack: true,
      hasVideoPlayback: true,
    }),
    'connected'
  )

  assert.equal(resolveCameraUiStatus({ peerState: 'recovering', hasTimedOut: true }), 'disconnected')
  assert.equal(resolveCameraUiStatus({ peerState: 'camera_stopped' }), 'camera_stopped')
  assert.equal(resolveCameraUiStatus({ peerState: 'failed' }), 'failed')
})

test('Performance telemetry records all WebRTC latency milestones without sensitive fields', () => {
  let t = 100
  const tracker = new WebRtcLatencyTracker({ nowFn: () => (t += 120), dev: false })
  tracker.mark(55, 'camera_stream_ready')
  tracker.mark(55, 'student_sender_init')
  tracker.mark(55, 'camera_ready_sent')
  tracker.mark(55, 'camera_ready_received')
  tracker.mark(55, 'offer_answer_completed')
  tracker.mark(55, 'peer_connection_connected')
  tracker.mark(55, 'remote_track_received')
  tracker.mark(55, 'first_video_frame_rendered')

  const rec = tracker.getRecord(55)
  assert.ok(rec)
  assert.equal(rec.durationsMs.cameraReadySentToFirstFrame, 600)
  assert.equal(rec.durationsMs.streamReadyToFirstFrame, 840)
  const serialized = JSON.stringify(rec)
  assert.equal(serialized.includes('sdp'), false)
  assert.equal(serialized.includes('token'), false)
})

test('TC-01/02/03/08/10: StudentSenderCore and TeacherReceiverCore complete handshake cleanly without alerts in both start orders and for multiple students', async () => {
  const sharedChannels = new Map()
  function createBusEcho() {
    return {
      connector: { pusher: { connection: { bind() {}, unbind() {} } } },
      private(name) {
        if (!sharedChannels.has(name)) {
          const listeners = new Map()
          const subs = []
          sharedChannels.set(name, {
            name,
            subscription: { subscribed: false },
            listen(ev, cb) {
              if (!listeners.has(ev)) listeners.set(ev, new Set())
              listeners.get(ev).add(cb)
              return this
            },
            stopListening(ev, cb) {
              listeners.get(ev)?.delete(cb)
              return this
            },
            subscribed(cb) {
              subs.push(cb)
              return this
            },
            error() { return this },
            markSubscribed() {
              this.subscription.subscribed = true
              for (const cb of [...subs]) cb()
            },
            broadcast(ev, payload) {
              for (const cb of [...(listeners.get(ev) || [])]) cb(payload)
            },
          })
        }
        return sharedChannels.get(name)
      },
      leave() {},
    }
  }

  const busEcho = createBusEcho()
  const makeBusApi = (senderRole) => ({
    async post(_url, body) {
      const ch = sharedChannels.get(`exam-monitor.${body.phienId}.student.${body.sinhVienId}`)
      queueMicrotask(() => {
        ch?.broadcast('.webrtc.signal', {
          phienId: body.phienId,
          sinhVienId: body.sinhVienId,
          senderRole,
          type: body.type,
          data: body.data,
        })
      })
      return { data: { status: true } }
    },
  })

  const receiverPcs = new Map()
  const senderPcs = new Map()
  const receiver = new TeacherReceiverCore({
    echo: busEcho,
    api: makeBusApi('teacher'),
    getRtcConfiguration: async () => ({ iceServers: [], turnConfigured: false }),
    createPeerConnection: () => {
      const pc = createFakePeerConnection()
      receiverPcs.set(pc.instanceId, pc)
      return pc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    createMediaStream: (t) => ({ getVideoTracks: () => t }),
  })
  receiver.setPhienId(77)

  const senderDeps = () => ({
    echo: busEcho,
    api: makeBusApi('student'),
    getRtcConfiguration: async () => ({ iceServers: [], turnConfigured: false }),
    createPeerConnection: () => {
      const pc = createFakePeerConnection()
      senderPcs.set(pc.instanceId, pc)
      return pc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
  })

  // TC-01 & TC-03: Giảng viên mở giám sát TRƯỚC cho SV #1, SV #1 bật cam & vào thi SAU (không cảnh báo nào)
  let track1 = null
  const states1 = []
  receiver.watchStudent(1, {
    onTrack: (s) => { track1 = s },
    onStateChange: (st) => states1.push(st),
  })
  busEcho.private('exam-monitor.77.student.1').markSubscribed()

  const sender1 = new StudentSenderCore(senderDeps())
  await sender1.init(77, 1, createFakeStream(true))
  busEcho.private('exam-monitor.77.student.1').markSubscribed()
  await new Promise((r) => setTimeout(r, 20))

  const pcRx1 = receiver.connections.get(1).pc
  const pcTx1 = sender1.peerConnection
  assert.ok(pcRx1, 'Teacher PeerConnection exists for student 1')
  assert.ok(pcTx1, 'Student PeerConnection exists for student 1')
  assert.ok(track1, 'Remote track delivered for student 1 without any violation alert')
  pcTx1.setStates({ connectionState: 'connected', iceConnectionState: 'connected' })
  pcRx1.setStates({ connectionState: 'connected', iceConnectionState: 'connected' })
  assert.equal(states1.at(-1), 'connected')

  // TC-02 & TC-08: SV #2 bắt đầu thi TRƯỚC, Giảng viên mở xem SV #2 SAU (song song cùng SV #1)
  const sender2 = new StudentSenderCore(senderDeps())
  await sender2.init(77, 2, createFakeStream(true))
  busEcho.private('exam-monitor.77.student.2').markSubscribed()
  await new Promise((r) => setTimeout(r, 10))

  let track2 = null
  const states2 = []
  receiver.watchStudent(2, {
    onTrack: (s) => { track2 = s },
    onStateChange: (st) => states2.push(st),
  })
  busEcho.private('exam-monitor.77.student.2').markSubscribed()
  await new Promise((r) => setTimeout(r, 20))

  assert.ok(track2, 'Remote track delivered for student 2 when student started first')
  receiver.connections.get(2).pc.setStates({ connectionState: 'connected', iceConnectionState: 'connected' })
  assert.equal(states2.at(-1), 'connected')
  assert.equal(states1.at(-1), 'connected')

  // TC-10: SV #1 nộp bài -> disconnect -> Teacher nhận camera_stopped & dọn PC gọn gàng
  sender1.disconnect()
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(states1.at(-1), 'camera_stopped')
  assert.equal(receiver.connections.get(1).pc, null)
  assert.equal(states2.at(-1), 'connected')

  sender2.disconnect()
  receiver.stopAll()
})
