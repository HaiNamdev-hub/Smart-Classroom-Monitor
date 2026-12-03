import { inspectSdp, logSdpDiagnostics, prepareRemoteDescription } from './sdpDiagnostics.js'
import latencyTracker from './latencyMetrics.js'
import { createCandidateBatcher, postWebRtcSignal } from './signalTransport.js'

const STUCK_NEGOTIATION_MS = 10000
const STABLE_ICE_CHECK_GRACE_MS = 18000
const MAX_RECOVERY_ATTEMPTS = 3

/**
 * Core WebRTC sender state machine (Sinh viên -> Giảng viên) với dependency injection
 * để chạy được cả trên trình duyệt và unit test Node cô lập.
 */
export class StudentSenderCore {
  constructor(deps = {}) {
    this.echo = deps.echo
    this.api = deps.api
    this.getRtcConfiguration = deps.getRtcConfiguration
    this.inspectSdp = deps.inspectSdp || inspectSdp
    this.prepareRemoteDescription = deps.prepareRemoteDescription || prepareRemoteDescription
    this.logSdpDiagnostics = deps.logSdpDiagnostics || logSdpDiagnostics
    this.latencyTracker = deps.latencyTracker || latencyTracker
    this.createPeerConnection = deps.createPeerConnection || ((config) => new RTCPeerConnection(config))
    this.createSessionDescription = deps.createSessionDescription || ((desc) => new RTCSessionDescription(desc))
    this.createIceCandidate = deps.createIceCandidate || ((cand) => new RTCIceCandidate(cand))
    this.nowMs = deps.nowMs || (() => Date.now())
    this.setTimeoutFn = deps.setTimeoutFn || globalThis.setTimeout.bind(globalThis)
    this.clearTimeoutFn = deps.clearTimeoutFn || globalThis.clearTimeout.bind(globalThis)
    this.isDev = deps.isDev ?? (() => {
      try {
        return Boolean(import.meta?.env?.DEV)
      } catch {
        return false
      }
    })

    this.phienId = null
    this.sinhVienId = null
    this.stream = null
    this.peerConnection = null
    this.echoChannel = null
    this.signalHandler = null
    this.wsConnectionHandler = null
    this.wsDisconnectedHandler = null
    this.wsWasDisconnected = false
    this.pendingCandidates = []
    this.connected = false
    this.onStateChange = null
    this.subscribed = false
    this.offerInProgress = false
    this.offerQueue = Promise.resolve()
    this.recoveryTimer = null
    this.recoveryCount = 0
    this.sessionGeneration = 0
    this.lastOfferSentAt = 0
    this.answerReceivedForCurrentPc = false
    this.candidateBatcher = createCandidateBatcher({
      setTimeoutFn: this.setTimeoutFn,
      clearTimeoutFn: this.clearTimeoutFn,
      sendBatch: (items) => {
        if (!Array.isArray(items) || items.length === 0) return Promise.resolve(true)
        if (items.length === 1) {
          return this.sendSignal('candidate', items[0])
        }
        return this.sendSignal('candidates', items)
      },
    })
  }

  debugLog(...args) {
    if (this.isDev()) {
      console.log('[WebRTC Sender Debug]', ...args)
    }
  }

  hasLiveVideoTrack(stream = this.stream) {
    return Boolean(stream?.getVideoTracks?.().some((track) => track.readyState === 'live'))
  }

  /**
   * Bắt đầu kết nối giám sát WebRTC
   */
  async init(phienId, sinhVienId, stream, onStateChange = null) {
    if (!phienId || !sinhVienId) {
      console.warn('[WebRTC Sender] Thiếu phienId hoặc sinhVienId, chưa thể kết nối WebRTC.')
      return
    }

    const nextPhienId = Number(phienId)
    const nextSinhVienId = Number(sinhVienId)
    this.latencyTracker.mark(nextSinhVienId, 'student_sender_init', { overwrite: false })

    if (this.phienId === nextPhienId && this.sinhVienId === nextSinhVienId) {
      this.onStateChange = onStateChange
      if (this.stream !== stream) {
        await this.updateStream(stream)
      } else if (
        this.subscribed &&
        this.hasLiveVideoTrack(this.stream) &&
        (!this.peerConnection || ['failed', 'closed', 'disconnected'].includes(this.peerConnection.connectionState))
      ) {
        await this.announceCameraReady()
      }
      return
    }

    this.sessionGeneration++
    this.closePeerConnection()
    this.unsubscribeChannel()
    this.recoveryCount = 0
    this.phienId = nextPhienId
    this.sinhVienId = nextSinhVienId
    this.stream = stream
    this.onStateChange = onStateChange

    this.debugLog(`Khởi tạo WebRTC Sender: phienId=${this.phienId}, sinhVienId=${this.sinhVienId}`)
    void this.getRtcConfiguration?.().catch(() => { })
    this.subscribeChannel()
  }

  async announceCameraReady() {
    if (!this.phienId || !this.sinhVienId || !this.hasLiveVideoTrack()) return false
    const sent = await this.sendSignal('camera_ready', null)
    if (sent) {
      this.latencyTracker.mark(this.sinhVienId, 'camera_ready_sent', { overwrite: false })
    }
    return sent
  }

  subscribeChannel() {
    if (this.echoChannel) {
      this.unsubscribeChannel()
    }

    const channelName = `exam-monitor.${this.phienId}.student.${this.sinhVienId}`
    const generation = this.sessionGeneration

    try {
      this.echoChannel = this.echo.private(channelName)

      this.signalHandler = (event) => {
        if (generation !== this.sessionGeneration) return
        if (event?.senderRole !== 'teacher') return
        this.debugLog(`Nhận signal '${event.type}' từ Giảng viên`)
        void this.handleTeacherSignal(event)
      }
      this.echoChannel.listen('.webrtc.signal', this.signalHandler)

      const onSubscribed = () => {
        if (generation !== this.sessionGeneration) return
        this.debugLog(`Kênh signaling đã subscribed thành công: ${channelName}`)
        this.subscribed = true
        if (this.hasLiveVideoTrack()) {
          void this.announceCameraReady()
        }
      }

      if (
        Boolean(this.echoChannel?.subscribed === true) ||
        Boolean(this.echoChannel?.subscription?.subscribed)
      ) {
        onSubscribed()
      } else {
        this.echoChannel.subscribed(onSubscribed)
      }

      this.echoChannel.error?.((error) => {
        if (generation !== this.sessionGeneration) return
        this.subscribed = false
        console.error('[WebRTC Sender] Không xác thực được signaling channel:', error)
      })

      this.bindWsReconnectListeners(generation)
    } catch (err) {
      console.error('[WebRTC Sender] Lỗi tham gia kênh signaling:', err)
    }
  }

  bindWsReconnectListeners(generation) {
    const pusherConn = this.echo?.connector?.pusher?.connection
    if (!pusherConn?.bind || this.wsConnectionHandler) return

    this.wsWasDisconnected = false
    this.wsDisconnectedHandler = () => {
      if (generation !== this.sessionGeneration) return
      this.wsWasDisconnected = true
    }
    this.wsConnectionHandler = () => {
      if (generation !== this.sessionGeneration) return
      if (!this.wsWasDisconnected) return
      this.wsWasDisconnected = false
      if (this.subscribed && this.hasLiveVideoTrack() && !this.connected) {
        this.recoveryCount = 0
        void this.announceCameraReady()
      }
    }
    pusherConn.bind('disconnected', this.wsDisconnectedHandler)
    pusherConn.bind('connected', this.wsConnectionHandler)
  }

  unbindWsReconnectListeners() {
    const pusherConn = this.echo?.connector?.pusher?.connection
    if (pusherConn?.unbind) {
      if (this.wsDisconnectedHandler) pusherConn.unbind('disconnected', this.wsDisconnectedHandler)
      if (this.wsConnectionHandler) pusherConn.unbind('connected', this.wsConnectionHandler)
    }
    this.wsDisconnectedHandler = null
    this.wsConnectionHandler = null
    this.wsWasDisconnected = false
  }

  unsubscribeChannel() {
    this.unbindWsReconnectListeners()
    if (this.echoChannel) {
      const channelName = `exam-monitor.${this.phienId}.student.${this.sinhVienId}`
      if (this.signalHandler && typeof this.echoChannel.stopListening === 'function') {
        this.echoChannel.stopListening('.webrtc.signal', this.signalHandler)
      }
      this.echo.leave(channelName)
      this.echoChannel = null
      this.signalHandler = null
      this.subscribed = false
    }
  }

  async handleTeacherSignal(event) {
    const { type, data } = event || {}

    switch (type) {
      case 'request_offer':
        this.debugLog('Giảng viên yêu cầu Offer. Xử lý tạo Offer...')
        if (data?.restart) {
          this.recoveryCount = 0
        }
        await this.createAndSendOffer(Boolean(data?.restart))
        break

      case 'answer':
        this.debugLog('Nhận Answer từ Giảng viên. Đang thiết lập Remote Description...')
        await this.handleAnswer(data)
        break

      case 'candidate':
        await this.handleRemoteCandidate(data)
        break

      case 'candidates':
        if (Array.isArray(data)) {
          for (const candidateItem of data) {
            await this.handleRemoteCandidate(candidateItem)
          }
        }
        break

      default:
        break
    }
  }

  async setupPeerConnection() {
    const expectedGeneration = this.sessionGeneration
    const expectedStream = this.stream
    this.closePeerConnection()
    if (!expectedStream || !this.hasLiveVideoTrack(expectedStream)) return null

    const rtcConfig = await this.getRtcConfiguration()
    if (expectedGeneration !== this.sessionGeneration || this.stream !== expectedStream) {
      return null
    }

    const pc = this.createPeerConnection({ iceServers: rtcConfig.iceServers })
    this.peerConnection = pc
    this.pendingCandidates = []
    this.answerReceivedForCurrentPc = false
    this.lastOfferSentAt = 0

    for (const track of expectedStream.getVideoTracks()) {
      if (track.readyState === 'live') {
        this.debugLog(`Thêm video track: ${track.label || track.id}`)
        pc.addTrack(track, expectedStream)
      }
    }

    pc.onicecandidate = (event) => {
      if (this.peerConnection !== pc || expectedGeneration !== this.sessionGeneration) return
      if (event?.candidate?.candidate) {
        const payload = typeof event.candidate.toJSON === 'function'
          ? event.candidate.toJSON()
          : event.candidate
        this.candidateBatcher.enqueue(payload)
      }
    }

    pc.onicegatheringstatechange = () => {
      if (this.peerConnection !== pc || expectedGeneration !== this.sessionGeneration) return
      if (pc.iceGatheringState === 'complete') {
        void this.candidateBatcher.flush()
      }
    }

    const handleConnectionChange = () => {
      if (this.peerConnection !== pc || expectedGeneration !== this.sessionGeneration) return
      const state = pc.connectionState || 'closed'
      const iceState = pc.iceConnectionState
      this.debugLog(`P2P ConnectionState: ${state} (ICE: ${iceState})`)

      if (state === 'connected') {
        this.connected = true
        this.clearTimeoutFn(this.recoveryTimer)
        this.recoveryTimer = null
        this.recoveryCount = 0
      } else if (state === 'failed' || state === 'disconnected' || iceState === 'failed') {
        this.connected = false
        this.scheduleRecovery(state === 'failed' || iceState === 'failed' ? 2500 : 7000)
      } else {
        this.connected = false
      }

      if (typeof this.onStateChange === 'function') {
        this.onStateChange(state)
      }
    }

    pc.onconnectionstatechange = handleConnectionChange
    pc.oniceconnectionstatechange = () => {
      if (this.peerConnection !== pc || expectedGeneration !== this.sessionGeneration) return
      this.debugLog(`ICE ConnectionState: ${pc.iceConnectionState}`)
      if (pc.iceConnectionState === 'failed' && pc.connectionState !== 'failed') {
        handleConnectionChange()
      }
    }

    return pc
  }

  scheduleRecovery(delayMs = 5000) {
    if (this.recoveryTimer || this.recoveryCount >= MAX_RECOVERY_ATTEMPTS || !this.hasLiveVideoTrack()) {
      return
    }
    const generation = this.sessionGeneration
    this.recoveryTimer = this.setTimeoutFn(async () => {
      this.recoveryTimer = null
      if (generation !== this.sessionGeneration || !this.hasLiveVideoTrack() || this.connected) return
      if (this.recoveryCount >= MAX_RECOVERY_ATTEMPTS) return
      this.recoveryCount++
      await this.createAndSendOffer(true)
    }, delayMs)
  }

  createAndSendOffer(forceRestart = false) {
    const generation = this.sessionGeneration
    this.offerQueue = this.offerQueue
      .then(() => this.performCreateAndSendOffer(forceRestart, generation))
      .catch((err) => {
        console.error('[WebRTC Sender] Lỗi trong hàng đợi Offer:', err)
      })
    return this.offerQueue
  }

  async performCreateAndSendOffer(forceRestart, generation) {
    if (generation !== this.sessionGeneration) return
    if (!this.hasLiveVideoTrack()) {
      console.warn('[WebRTC Sender] Không có webcam live để tạo offer.')
      await this.sendSignal('camera_stopped', null)
      return
    }

    this.offerInProgress = true
    try {
      const currentPc = this.peerConnection
      const now = this.nowMs()
      const elapsedSinceOffer = now - (this.lastOfferSentAt || 0)

      if (!forceRestart && currentPc) {
        const pcState = currentPc.connectionState
        const iceState = currentPc.iceConnectionState

        // Đang có Offer mới gửi gần đây: chống burst trùng trong 1.5s, còn trong ngưỡng 10s
        // thì gửi lại đúng Offer hiện tại mà KHÔNG phá hủy PeerConnection / STUN đang thương lượng.
        if (currentPc.signalingState === 'have-local-offer' && elapsedSinceOffer < STUCK_NEGOTIATION_MS) {
          if (elapsedSinceOffer >= 1500 && currentPc.localDescription) {
            const existingPayload = typeof currentPc.localDescription.toJSON === 'function'
              ? currentPc.localDescription.toJSON()
              : { type: currentPc.localDescription.type, sdp: currentPc.localDescription.sdp }
            this.lastOfferSentAt = now
            await this.sendSignal('offer', existingPayload)
          } else {
            this.debugLog('Đang chờ Answer cho Offer vừa gửi; bỏ qua request_offer trùng.')
          }
          return
        }

        // Answer đã nhận và ICE đang kiểm tra bình thường trong ngưỡng grace: không ngắt ngang
        if (
          currentPc.signalingState === 'stable' &&
          pcState === 'connecting' &&
          this.answerReceivedForCurrentPc &&
          iceState !== 'failed' &&
          elapsedSinceOffer < STABLE_ICE_CHECK_GRACE_MS
        ) {
          this.debugLog('ICE đang thương lượng bình thường; giữ nguyên PeerConnection hiện tại.')
          return
        }
      }

      // Tạo mới PeerConnection nếu: forceRestart, chưa có PC, PC hỏng,
      // hoặc SV đang 'connected' với tab cũ của GV (vd: GV vừa F5 trang)
      // hoặc Offer trước đó đã chờ quá lâu chưa nhận được Answer.
      const shouldRebuildPc =
        forceRestart ||
        !currentPc ||
        ['failed', 'closed', 'disconnected', 'connected'].includes(currentPc.connectionState) ||
        currentPc.iceConnectionState === 'failed' ||
        (currentPc.signalingState === 'have-local-offer' && elapsedSinceOffer >= STUCK_NEGOTIATION_MS) ||
        (currentPc.signalingState === 'stable' && elapsedSinceOffer >= STABLE_ICE_CHECK_GRACE_MS)

      let pc = currentPc
      if (shouldRebuildPc) {
        pc = await this.setupPeerConnection()
      }

      if (!pc || this.peerConnection !== pc || generation !== this.sessionGeneration) return

      const offer = await pc.createOffer({
        offerToReceiveAudio: false,
        offerToReceiveVideo: false,
      })
      if (this.peerConnection !== pc || generation !== this.sessionGeneration) return

      await pc.setLocalDescription(offer)
      if (this.peerConnection !== pc || generation !== this.sessionGeneration) return

      this.debugLog('Đã tạo Offer và setLocalDescription')
      const localDescription = pc.localDescription
      const diagnostics = await this.inspectSdp(localDescription, 'Offer phía Sinh viên')
      this.logSdpDiagnostics('Sender', 'outgoing offer', diagnostics)

      const payload = typeof localDescription.toJSON === 'function'
        ? localDescription.toJSON()
        : { type: localDescription.type, sdp: localDescription.sdp }

      this.lastOfferSentAt = this.nowMs()
      this.answerReceivedForCurrentPc = false
      await this.sendSignal('offer', payload)
    } catch (err) {
      console.error('[WebRTC Sender] Lỗi tạo và gửi Offer:', err)
    } finally {
      this.offerInProgress = false
    }
  }

  async handleAnswer(answerData) {
    const pc = this.peerConnection
    if (!pc || !answerData) return

    try {
      if (answerData.type !== 'answer') throw new Error('payload phải có type="answer".')
      const prepared = await this.prepareRemoteDescription(answerData, 'Answer nhận từ Giảng viên')
      this.logSdpDiagnostics('Sender', 'incoming answer', prepared.diagnostics)
      if (this.peerConnection !== pc || pc.signalingState !== 'have-local-offer') {
        this.debugLog('Bỏ qua Answer đến trễ hoặc thuộc PeerConnection cũ')
        return
      }

      await pc.setRemoteDescription(this.createSessionDescription(prepared.description))
      if (this.peerConnection !== pc) return
      this.answerReceivedForCurrentPc = true
      this.debugLog('Đã gán RemoteDescription Answer thành công')

      while (this.pendingCandidates.length > 0 && this.peerConnection === pc) {
        const candidate = this.pendingCandidates.shift()
        if (candidate?.candidate) {
          try {
            await pc.addIceCandidate(this.createIceCandidate(candidate))
          } catch (candErr) {
            console.warn('[WebRTC Sender] Bỏ qua ICE candidate lỗi:', candErr.message)
          }
        }
      }
    } catch (err) {
      console.error('[WebRTC Sender] Lỗi gán RemoteDescription Answer:', err)
    }
  }

  async handleRemoteCandidate(candidateData) {
    if (!candidateData?.candidate) return

    try {
      if (this.peerConnection?.remoteDescription) {
        await this.peerConnection.addIceCandidate(this.createIceCandidate(candidateData))
      } else {
        this.pendingCandidates.push(candidateData)
      }
    } catch (err) {
      console.warn('[WebRTC Sender] Lỗi thêm ICE candidate từ Giảng viên:', err.message)
    }
  }

  async updateStream(newStream) {
    this.sessionGeneration++
    this.stream = newStream
    this.recoveryCount = 0
    this.closePeerConnection()

    if (this.hasLiveVideoTrack(this.stream)) {
      this.debugLog('Camera đã bật lại, gửi camera_ready.')
      if (this.subscribed) {
        await this.announceCameraReady()
      }
    }
  }

  async notifyCameraStopped() {
    this.sessionGeneration++
    this.stream = null
    this.closePeerConnection()
    await this.sendSignal('camera_stopped', null)

    if (typeof this.onStateChange === 'function') {
      this.onStateChange('camera_stopped')
    }
  }

  async sendSignal(type, data) {
    if (!this.phienId || !this.sinhVienId) return false

    const expectedGeneration = this.sessionGeneration
    try {
      return await postWebRtcSignal(
        this.api,
        {
          phienId: this.phienId,
          sinhVienId: this.sinhVienId,
          type,
          data,
        },
        {
          setTimeoutFn: this.setTimeoutFn,
          isStillValid: () =>
            expectedGeneration === this.sessionGeneration &&
            Boolean(this.phienId && this.sinhVienId),
        }
      )
    } catch (err) {
      console.warn(`[WebRTC Sender] Không thể gửi signaling '${type}':`, err.message)
      return false
    }
  }

  closePeerConnection() {
    this.clearTimeoutFn(this.recoveryTimer)
    this.recoveryTimer = null
    this.candidateBatcher?.clear()
    if (this.peerConnection) {
      this.peerConnection.onicecandidate = null
      this.peerConnection.onicegatheringstatechange = null
      this.peerConnection.onconnectionstatechange = null
      this.peerConnection.oniceconnectionstatechange = null
      this.peerConnection.close()
      this.peerConnection = null
    }
    this.connected = false
    this.pendingCandidates = []
    this.answerReceivedForCurrentPc = false
    this.lastOfferSentAt = 0
  }

  disconnect() {
    this.sessionGeneration++
    const wasActive = this.connected || this.subscribed
    const phienId = this.phienId
    const sinhVienId = this.sinhVienId

    this.closePeerConnection()
    this.unsubscribeChannel()
    this.stream = null
    this.phienId = null
    this.sinhVienId = null
    this.recoveryCount = 0

    if (wasActive && phienId && sinhVienId) {
      void this.api.post('/webrtc/signal', {
        phienId,
        sinhVienId,
        type: 'camera_stopped',
        data: null,
      }).catch(() => { })
    }
  }
}
