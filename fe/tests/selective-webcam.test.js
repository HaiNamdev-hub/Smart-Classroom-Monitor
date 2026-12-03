import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../reverb' || specifier === '../api') {
      return { shortCircuit: true, url: `mock:${specifier}` }
    }
    if ((specifier === './sdpDiagnostics' || specifier === './iceConfig') && context.parentURL?.endsWith('/teacherReceiver.js')) {
      return nextResolve(`${specifier}.js`, context)
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'mock:../reverb') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export default { private() { return { listen() { return this }, stopListening() { return this }, subscribed() { return this }, error() { return this } } }, leave() {} }',
      }
    }
    if (url === 'mock:../api') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export default { post: async () => ({ data: { status: true } }) }',
      }
    }
    if (url.endsWith('/teacherReceiver.js') || url.endsWith('/sdpDiagnostics.js')) {
      const result = nextLoad(url, context)
      const text = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8')
      return {
        ...result,
        source: text.replace(/import\.meta\.env\./g, '(import.meta.env || {}).'),
      }
    }
    return nextLoad(url, context)
  },
})

const { TeacherReceiver } = await import('../src/services/webrtc/teacherReceiver.js')

function createInstrumentedEcho({ initialSubscribed = true } = {}) {
  const channels = new Map()
  return {
    channels,
    private(name) {
      if (!channels.has(name)) {
        const listeners = new Map()
        const subCallbacks = []
        const ch = {
          subscription: { subscribed: initialSubscribed },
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
          listenerCount(ev) {
            return listeners.get(ev)?.size || 0
          },
          subscribed(cb) {
            subCallbacks.push(cb)
            if (ch.subscription.subscribed) cb()
            return ch
          },
          triggerSubscribed() {
            ch.subscription.subscribed = true
            for (const cb of [...subCallbacks]) cb()
          },
          error() {
            return ch
          },
          emit(ev, payload) {
            for (const cb of [...(listeners.get(ev) || [])]) cb(payload)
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

function createMockPeerConnection(id) {
  return {
    id,
    connectionState: 'connecting',
    iceConnectionState: 'checking',
    signalingState: 'stable',
    remoteDescription: null,
    localDescription: null,
    closed: false,
    onicecandidate: null,
    ontrack: null,
    onconnectionstatechange: null,
    oniceconnectionstatechange: null,
    async setRemoteDescription(desc) {
      this.remoteDescription = desc
      this.signalingState = 'have-remote-offer'
    },
    async createAnswer() {
      return {
        type: 'answer',
        sdp: 'v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n',
        toJSON() {
          return { type: this.type, sdp: this.sdp }
        },
      }
    },
    async setLocalDescription(desc) {
      this.localDescription = desc
      this.signalingState = 'stable'
    },
    async addIceCandidate() {},
    close() {
      this.closed = true
      this.connectionState = 'closed'
    },
  }
}

test('TC01 & TC04: unstarted or camera-unready students create 0 PeerConnection and send 0 request_offer', () => {
  const echo = createInstrumentedEcho()
  const apiCalls = []
  let pcCount = 0

  const receiver = new TeacherReceiver({
    echo,
    api: {
      async post(url, body) {
        apiCalls.push({ url, body })
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }] }),
    createPeerConnection: () => createMockPeerConnection(++pcCount),
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
  })

  receiver.setPhienId(77)
  const studentIds = Array.from({ length: 40 }, (_, idx) => idx + 1)
  receiver.watchSessionAlerts(studentIds, () => {})

  // Mount trang 1 (9 ô) khi chưa ai bật camera (TC01 / TC04)
  for (let sId = 1; sId <= 9; sId++) {
    receiver.watchStudent(sId, { eligible: true, autoConnect: false })
  }

  assert.equal(pcCount, 0)
  assert.equal(apiCalls.length, 0)
  for (let sId = 1; sId <= 9; sId++) {
    assert.equal(receiver.connections.get(sId).retryTimer, null)
    assert.equal(receiver.connections.get(sId).pc, null)
  }

  receiver.stopAll()
})

test('TC02 & TC03: camera_ready starts ONLY that student without interrupting active student #1', async () => {
  const echo = createInstrumentedEcho()
  const apiCalls = []
  const pcsByStudent = new Map()
  let nextPcId = 0
  let readyEvents = 0

  const receiver = new TeacherReceiver({
    echo,
    api: {
      async post(_url, body) {
        apiCalls.push(body)
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }] }),
    createPeerConnection: () => {
      const pc = createMockPeerConnection(++nextPcId)
      return pc
    },
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    createMediaStream: (t) => ({ tracks: t }),
  })

  receiver.setPhienId(78)
  receiver.watchStudent(1, {
    eligible: true,
    autoConnect: false,
    onCameraReady: () => readyEvents++,
  })
  receiver.watchStudent(2, {
    eligible: true,
    autoConnect: false,
    onCameraReady: () => readyEvents++,
  })

  // Ban đầu cả 2 im lặng
  assert.equal(apiCalls.length, 0)
  assert.equal(nextPcId, 0)

  // SV1 bật camera -> chỉ gửi request_offer cho SV1
  const ch1 = echo.channels.get('exam-monitor.78.student.1')
  ch1.emit('.webrtc.signal', { senderRole: 'student', type: 'camera_ready', data: null })
  assert.equal(apiCalls.filter((c) => c.type === 'request_offer').length, 1)
  assert.equal(apiCalls[0].sinhVienId, 1)
  assert.equal(readyEvents, 1)

  const validOffer = {
    type: 'offer',
    sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n',
  }
  await receiver.handleStudentSignal(1, { senderRole: 'student', type: 'offer', data: validOffer })
  const pc1 = receiver.connections.get(1).pc
  pcsByStudent.set(1, pc1)
  assert.ok(pc1)
  pc1.connectionState = 'connected'
  pc1.onconnectionstatechange()

  // SV2 bật camera sau -> SV1 vẫn giữ nguyên đúng PeerConnection cũ, không đóng/reload
  const ch2 = echo.channels.get('exam-monitor.78.student.2')
  ch2.emit('.webrtc.signal', { senderRole: 'student', type: 'camera_ready', data: null })
  assert.equal(apiCalls.filter((c) => c.type === 'request_offer' && c.sinhVienId === 2).length, 1)
  assert.equal(apiCalls.filter((c) => c.type === 'request_offer' && c.sinhVienId === 1).length, 1)
  assert.equal(receiver.connections.get(1).pc, pc1)
  assert.equal(pc1.closed, false)

  receiver.stopAll()
})

test('TC05, TC06 & TC07: submission cleans up resources; ready student auto-connects on mount; page switch leaks 0 listeners', async () => {
  const echo = createInstrumentedEcho()
  const apiCalls = []
  let pcCount = 0

  const receiver = new TeacherReceiver({
    echo,
    api: {
      async post(_url, body) {
        apiCalls.push(body)
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }] }),
    createPeerConnection: () => createMockPeerConnection(++pcCount),
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
    createMediaStream: (t) => ({ tracks: t }),
  })

  receiver.setPhienId(79)
  receiver.watchSessionAlerts([1, 2, 10], () => {})

  // TC06: SV1 đã ready sẵn -> mở trang tự động gửi request_offer ngay
  receiver.watchStudent(1, { eligible: true, autoConnect: true })
  assert.equal(apiCalls.filter((c) => c.sinhVienId === 1 && c.type === 'request_offer').length, 1)

  const validOffer = {
    type: 'offer',
    sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\n',
  }
  await receiver.handleStudentSignal(1, { senderRole: 'student', type: 'offer', data: validOffer })
  const pc1 = receiver.connections.get(1).pc
  assert.ok(pc1)

  // TC05: SV1 nộp bài -> đóng PC, clear timer, gỡ .webrtc.signal nhưng vẫn giữ alert listener
  receiver.stopWatching(1)
  assert.equal(pc1.closed, true)
  const ch1 = echo.channels.get('exam-monitor.79.student.1')
  assert.equal(ch1.listenerCount('.webrtc.signal'), 0)
  assert.equal(ch1.listenerCount('.exam.violation'), 1)

  // TC07: chuyển trang qua lại nhiều lần trên SV2 không làm nhân bản listener .webrtc.signal
  for (let i = 0; i < 4; i++) {
    receiver.watchStudent(2, { eligible: true, autoConnect: false })
    assert.equal(echo.channels.get('exam-monitor.79.student.2').listenerCount('.webrtc.signal'), 1)
    receiver.stopWatching(2)
    assert.equal(echo.channels.get('exam-monitor.79.student.2').listenerCount('.webrtc.signal'), 0)
  }

  receiver.stopAll()
})

test('TC06 async subscribe: waits for Echo subscription_succeeded before sending request_offer', () => {
  const echo = createInstrumentedEcho({ initialSubscribed: false })
  const apiCalls = []

  const receiver = new TeacherReceiver({
    echo,
    api: {
      async post(_url, body) {
        apiCalls.push(body)
        return { data: { status: true } }
      },
    },
    getRtcConfiguration: async () => ({ iceServers: [] }),
    createPeerConnection: () => createMockPeerConnection(1),
    createSessionDescription: (d) => d,
    createIceCandidate: (c) => c,
  })

  receiver.setPhienId(80)
  receiver.watchStudent(5, { eligible: true, autoConnect: true })
  assert.equal(apiCalls.length, 0)

  echo.channels.get('exam-monitor.80.student.5').triggerSubscribed()
  assert.equal(apiCalls.filter((c) => c.sinhVienId === 5 && c.type === 'request_offer').length, 1)

  receiver.stopAll()
})
