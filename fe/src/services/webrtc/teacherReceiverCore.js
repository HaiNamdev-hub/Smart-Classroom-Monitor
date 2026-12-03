import { inspectSdp, logSdpDiagnostics, prepareRemoteDescription } from './sdpDiagnostics.js'
import latencyTracker from './latencyMetrics.js'
import { createCandidateBatcher, postWebRtcSignal } from './signalTransport.js'

const DUPLICATE_OFFER_COOLDOWN_MS = 1500
const RETRY_INTERVAL_MS = 5000
const ACTIVE_ICE_GRACE_MS = 15000
const MAX_RETRY_ATTEMPTS = 3
const MAX_RECOVERY_ATTEMPTS = 3

/**
 * Core WebRTC Receiver state machine (Giảng viên nhận webcam nhiều Sinh viên)
 * hỗ trợ dependency injection để unit test cô lập hoàn toàn khỏi trình duyệt.
 */
export class TeacherReceiverCore {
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
    this.createMediaStream = deps.createMediaStream || ((tracks) => new MediaStream(tracks))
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
    this.connections = new Map()
    this.channelRefs = new Map()
    this.sessionAlertSubscriptions = new Map()
    this.sessionAlertHandler = null
    this.wsConnectionHandler = null
    this.wsDisconnectedHandler = null
    this.wsWasDisconnected = false
  }

  debugLog(...args) {
    if (this.isDev()) {
      console.log('[WebRTC Receiver Debug]', ...args)
    }
  }

  setPhienId(phienId) {
    const nextId = Number(phienId)
    if (this.phienId && this.phienId !== nextId) {
      this.stopAll()
    }
    this.phienId = nextId
    this.bindWsReconnectListeners()
  }

  bindWsReconnectListeners() {
    const pusherConn = this.echo?.connector?.pusher?.connection
    if (!pusherConn?.bind || this.wsConnectionHandler) return

    this.wsDisconnectedHandler = () => {
      this.wsWasDisconnected = true
    }
    this.wsConnectionHandler = () => {
      if (!this.wsWasDisconnected) return
      this.wsWasDisconnected = false
      for (const [sId, conn] of [...this.connections.entries()]) {
        if (conn.disposed || conn.connectionState === 'connected' || conn.connectionState === 'camera_stopped') {
          continue
        }
        conn.retryCount = 0
        conn.recoveryCount = 0
        conn.seenOfferChecksums.clear()
        conn.forceAcceptNextOffer = true
        this.sendRequestOfferWithRetry(sId, { restart: true, isRecovery: true })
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

  retainChannel(channelName) {
    let entry = this.channelRefs.get(channelName)
    if (entry) {
      entry.references++
      return entry
    }

    const channel = this.echo.private(channelName)
    entry = {
      channel,
      references: 1,
      isSubscribed: Boolean(channel?.subscribed === true || channel?.subscription?.subscribed),
      subscribedCallbacks: new Set(),
      errorCallbacks: new Set(),
    }

    channel.subscribed(() => {
      entry.isSubscribed = true
      for (const callback of [...entry.subscribedCallbacks]) {
        callback()
      }
    })

    channel.error?.((error) => {
      entry.isSubscribed = false
      for (const callback of [...entry.errorCallbacks]) {
        callback(error)
      }
    })

    this.channelRefs.set(channelName, entry)
    return entry
  }

  releaseChannel(channelName) {
    const entry = this.channelRefs.get(channelName)
    if (!entry) return
    entry.references--
    if (entry.references <= 0) {
      entry.subscribedCallbacks.clear()
      entry.errorCallbacks.clear()
      this.echo.leave(channelName)
      this.channelRefs.delete(channelName)
    }
  }

  watchSessionAlerts(studentIds, onAlert) {
    if (!this.phienId) return
    this.sessionAlertHandler = onAlert
    const wanted = new Set(studentIds.map(Number))

    for (const [studentId, subscription] of [...this.sessionAlertSubscriptions.entries()]) {
      if (wanted.has(studentId)) continue
      subscription.channel.stopListening('.exam.violation', subscription.violationHandler)
      subscription.channel.stopListening('.exam.protection-alert', subscription.protectionHandler)
      this.releaseChannel(subscription.channelName)
      this.sessionAlertSubscriptions.delete(studentId)
    }

    for (const studentId of wanted) {
      if (this.sessionAlertSubscriptions.has(studentId)) continue
      const channelName = `exam-monitor.${this.phienId}.student.${studentId}`
      const entry = this.retainChannel(channelName)
      const violationHandler = (event) => this.sessionAlertHandler?.(event)
      const protectionHandler = (event) => this.sessionAlertHandler?.({ ...event, canXemXet: true, daXacMinh: false })
      entry.channel.listen('.exam.violation', violationHandler)
      entry.channel.listen('.exam.protection-alert', protectionHandler)
      this.sessionAlertSubscriptions.set(studentId, {
        channelName,
        channel: entry.channel,
        violationHandler,
        protectionHandler,
      })
    }
  }

  /**
   * Theo dõi webcam của một Sinh viên (tách biệt hoàn toàn với alert subscription).
   */
  watchStudent(sinhVienId, { onTrack, onStateChange, onAlert, attemptStarted = true } = {}) {
    if (!this.phienId || !sinhVienId) {
      console.warn('[WebRTC Receiver] Thiếu phienId hoặc sinhVienId')
      return
    }

    this.bindWsReconnectListeners()
    const sId = Number(sinhVienId)

    if (this.connections.has(sId)) {
      this.stopWatching(sId)
    }

    const conn = {
      sinhVienId: sId,
      pc: null,
      channel: null,
      channelEntry: null,
      channelName: null,
      signalHandler: null,
      subscribedCallback: null,
      errorCallback: null,
      pendingCandidates: [],
      offerQueue: Promise.resolve(),
      lastOfferChecksum: null,
      lastOfferProcessedAt: 0,
      hasRemoteOffer: false,
      answerSentForLastOffer: false,
      forceAcceptNextOffer: false,
      seenOfferChecksums: new Set(),
      attemptStarted: Boolean(attemptStarted),
      onTrack,
      onStateChange,
      onAlert,
      connectionState: attemptStarted ? 'waiting' : 'not_started',
      retryTimer: null,
      recoveryTimer: null,
      negotiationTimer: null,
      retryCount: 0,
      recoveryCount: 0,
      subscribed: false,
      disposed: false,
      candidateBatcher: createCandidateBatcher({
        setTimeoutFn: this.setTimeoutFn,
        clearTimeoutFn: this.clearTimeoutFn,
        sendBatch: (items) => {
          if (!Array.isArray(items) || items.length === 0) return Promise.resolve(true)
          if (items.length === 1) {
            return this.sendSignal(sId, 'candidate', items[0])
          }
          return this.sendSignal(sId, 'candidates', items)
        },
      }),
    }

    this.connections.set(sId, conn)
    void this.getRtcConfiguration?.().catch(() => {})

    const channelName = `exam-monitor.${this.phienId}.student.${sId}`

    try {
      conn.channelName = channelName
      const entry = this.retainChannel(channelName)
      conn.channelEntry = entry
      conn.channel = entry.channel

      conn.signalHandler = (event) => {
        if (conn.disposed || this.connections.get(sId) !== conn) return
        if (event?.senderRole !== 'student') return
        this.debugLog(`Nhận signal '${event.type}' từ SV #${sId}`)
        void this.handleStudentSignal(sId, event)
      }
      conn.channel.listen('.webrtc.signal', conn.signalHandler)

      conn.subscribedCallback = () => {
        if (conn.disposed || this.connections.get(sId) !== conn) return
        this.debugLog(`Kênh đã subscribed thành công: ${channelName}`)
        conn.subscribed = true
        this.sendRequestOfferWithRetry(sId, { restart: false, isRecovery: false })
      }

      conn.errorCallback = (error) => {
        if (conn.disposed || this.connections.get(sId) !== conn) return
        conn.subscribed = false
        this.clearTimeoutFn(conn.retryTimer)
        this.clearTimeoutFn(conn.negotiationTimer)
        conn.retryTimer = null
        conn.negotiationTimer = null
        conn.connectionState = 'failed'
        console.error(`[WebRTC Receiver] Không subscribe được kênh SV #${sId}:`, error)
        conn.onStateChange?.('failed')
      }

      entry.subscribedCallbacks.add(conn.subscribedCallback)
      entry.errorCallbacks.add(conn.errorCallback)

      const isAlreadySubscribed =
        Boolean(entry.isSubscribed) ||
        Boolean(conn.channel?.subscribed === true) ||
        Boolean(conn.channel?.subscription?.subscribed)

      if (isAlreadySubscribed) {
        conn.subscribedCallback()
      }
    } catch (err) {
      console.error(`[WebRTC Receiver] Lỗi kết nối kênh SV #${sId}:`, err)
    }
  }

  /**
   * Gửi request_offer kèm retry thông minh: không phá PeerConnection khi ICE đang checking bình thường.
   */
  sendRequestOfferWithRetry(sinhVienId, options = false) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn || conn.disposed || conn.connectionState === 'camera_stopped') return

    const normalized = typeof options === 'boolean'
      ? { restart: options, isRecovery: false }
      : { restart: Boolean(options?.restart), isRecovery: Boolean(options?.isRecovery) }

    this.clearTimeoutFn(conn.retryTimer)
    this.clearTimeoutFn(conn.negotiationTimer)
    conn.retryTimer = null
    conn.negotiationTimer = null

    const shouldRestart = Boolean(normalized.restart)
    if (shouldRestart) {
      conn.forceAcceptNextOffer = true
      conn.seenOfferChecksums.clear()
    }

    const nextState = normalized.isRecovery
      ? 'recovering'
      : (conn.attemptStarted ? 'connecting' : 'not_started')
    conn.connectionState = nextState
    conn.onStateChange?.(nextState)

    void this.sendSignal(sId, 'request_offer', shouldRestart ? { restart: true } : null)

    conn.retryTimer = this.setTimeoutFn(() => {
      conn.retryTimer = null
      if (conn.disposed || this.connections.get(sId) !== conn) return
      if (conn.connectionState === 'connected' || conn.connectionState === 'camera_stopped') return

      const iceStillChecking =
        conn.hasRemoteOffer &&
        conn.answerSentForLastOffer &&
        conn.pc &&
        conn.pc.connectionState === 'connecting' &&
        !['failed', 'disconnected', 'closed'].includes(conn.pc.iceConnectionState)

      if (iceStillChecking) {
        this.debugLog(`SV #${sId} đang kiểm tra ICE bình thường; chờ thêm trước khi restart.`)
        conn.negotiationTimer = this.setTimeoutFn(() => {
          conn.negotiationTimer = null
          if (conn.disposed || this.connections.get(sId) !== conn) return
          if (conn.connectionState === 'connected' || conn.connectionState === 'camera_stopped') return

          if (conn.retryCount < MAX_RETRY_ATTEMPTS) {
            conn.retryCount++
            this.closePeerConnection(sId)
            this.sendRequestOfferWithRetry(sId, { restart: true, isRecovery: true })
          } else {
            conn.connectionState = conn.attemptStarted ? 'disconnected' : 'not_started'
            conn.onStateChange?.(conn.connectionState)
          }
        }, ACTIVE_ICE_GRACE_MS)
        return
      }

      // Sinh viên chưa bắt đầu làm bài -> không spam retry và không báo Mất kết nối
      if (!conn.attemptStarted) {
        conn.connectionState = 'not_started'
        conn.onStateChange?.('not_started')
        return
      }

      if (conn.retryCount < MAX_RETRY_ATTEMPTS) {
        conn.retryCount++
        this.debugLog(`Retry gửi request_offer lần ${conn.retryCount} cho SV #${sId}`)
        this.sendRequestOfferWithRetry(sId, { restart: normalized.restart, isRecovery: normalized.isRecovery })
      } else {
        conn.connectionState = 'disconnected'
        conn.onStateChange?.('disconnected')
      }
    }, RETRY_INTERVAL_MS)
  }

  async handleStudentSignal(sinhVienId, event) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn || conn.disposed) return

    const { type, data } = event || {}

    switch (type) {
      case 'offer':
        this.debugLog(`Đang xử lý Offer từ SV #${sId}`)
        this.clearTimeoutFn(conn.retryTimer)
        this.clearTimeoutFn(conn.negotiationTimer)
        conn.retryTimer = null
        conn.negotiationTimer = null
        conn.offerQueue = conn.offerQueue
          .then(() => this.handleOffer(sId, data))
          .catch((error) => console.error(`[WebRTC Receiver] Offer queue SV #${sId}:`, error))
        await conn.offerQueue
        break

      case 'candidate':
        await this.handleRemoteCandidate(sId, data)
        break

      case 'candidates':
        if (Array.isArray(data)) {
          for (const candidateItem of data) {
            await this.handleRemoteCandidate(sId, candidateItem)
          }
        }
        break

      case 'camera_ready': {
        this.debugLog(`SV #${sId} camera sẵn sàng. Yêu cầu tạo Offer...`)
        this.latencyTracker.mark(sId, 'camera_ready_received')
        const hadExistingPc = Boolean(conn.pc)
        conn.attemptStarted = true
        conn.retryCount = 0
        conn.recoveryCount = 0
        this.closePeerConnection(sId)
        conn.connectionState = 'camera_ready'
        conn.onStateChange?.('camera_ready')
        this.sendRequestOfferWithRetry(sId, { restart: hadExistingPc, isRecovery: false })
        break
      }

      case 'camera_stopped':
        this.debugLog(`SV #${sId} camera đã tắt`)
        this.clearTimeoutFn(conn.retryTimer)
        this.clearTimeoutFn(conn.negotiationTimer)
        conn.retryTimer = null
        conn.negotiationTimer = null
        conn.retryCount = 0
        conn.recoveryCount = 0
        this.closePeerConnection(sId)
        conn.connectionState = 'camera_stopped'
        conn.onStateChange?.('camera_stopped')
        break

      default:
        break
    }
  }

  /**
   * Khởi tạo RTCPeerConnection cho Receiver
   * QUAN TRỌNG: Không gọi addTransceiver trước setRemoteDescription(offer)
   */
  async setupPeerConnection(sinhVienId) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn || conn.disposed) return null

    const hadExistingPc = Boolean(conn.pc)
    const preserveEarlyCandidates = !hadExistingPc || conn.hasRemoteOffer
    this.closePeerConnection(sId, {
      preserveOfferDedupe: true,
      preservePendingCandidates: preserveEarlyCandidates,
    })
    const rtcConfig = await this.getRtcConfiguration()
    if (conn.disposed || this.connections.get(sId) !== conn) return null

    const pc = this.createPeerConnection({ iceServers: rtcConfig.iceServers })
    conn.pc = pc
    if (!Array.isArray(conn.pendingCandidates)) {
      conn.pendingCandidates = []
    }

    pc.ontrack = (event) => {
      if (conn.disposed || conn.pc !== pc) return
      this.debugLog(`ĐÃ NHẬN remote video track từ SV #${sId}`)
      this.latencyTracker.mark(sId, 'remote_track_received')
      if (typeof conn.onTrack === 'function') {
        const remoteStream = event.streams?.[0] || this.createMediaStream([event.track])
        conn.onTrack(remoteStream)
      }
    }

    pc.onicecandidate = (event) => {
      if (conn.disposed || conn.pc !== pc) return
      if (event?.candidate?.candidate) {
        const payload = typeof event.candidate.toJSON === 'function'
          ? event.candidate.toJSON()
          : event.candidate
        conn.candidateBatcher.enqueue(payload)
      }
    }

    pc.onicegatheringstatechange = () => {
      if (conn.disposed || conn.pc !== pc) return
      if (pc.iceGatheringState === 'complete') {
        void conn.candidateBatcher.flush()
      }
    }

    const handleStateTransition = () => {
      if (conn.disposed || conn.pc !== pc) return
      const state = pc.connectionState || 'closed'
      const iceState = pc.iceConnectionState
      this.debugLog(`P2P ConnectionState SV #${sId}: ${state} (ICE: ${iceState})`)

      if (state === 'connected') {
        conn.connectionState = 'connected'
        this.clearTimeoutFn(conn.retryTimer)
        this.clearTimeoutFn(conn.recoveryTimer)
        this.clearTimeoutFn(conn.negotiationTimer)
        conn.retryTimer = null
        conn.recoveryTimer = null
        conn.negotiationTimer = null
        conn.retryCount = 0
        conn.recoveryCount = 0
        this.latencyTracker.mark(sId, 'peer_connection_connected')
        conn.onStateChange?.('connected')
        return
      }

      if (state === 'disconnected' || state === 'failed' || iceState === 'failed') {
        this.scheduleConnectionRecovery(sId, pc, conn)
        return
      }

      if (state === 'connecting') {
        conn.connectionState = conn.recoveryCount > 0 ? 'recovering' : 'connecting'
        conn.onStateChange?.(conn.connectionState)
      }
    }

    pc.onconnectionstatechange = handleStateTransition
    pc.oniceconnectionstatechange = () => {
      if (conn.disposed || conn.pc !== pc) return
      this.debugLog(`ICE ConnectionState SV #${sId}: ${pc.iceConnectionState}`)
      if (pc.iceConnectionState === 'failed' && pc.connectionState !== 'failed') {
        handleStateTransition()
      }
    }

    return pc
  }

  shouldSkipDuplicateOffer(conn, checksum) {
    if (conn.forceAcceptNextOffer) return false
    if (!conn.seenOfferChecksums.has(checksum)) return false
    if (!conn.pc) return false

    const pcState = conn.pc.connectionState
    if (['closed', 'failed', 'disconnected'].includes(pcState)) return false
    if (pcState === 'connected') return true

    const elapsed = this.nowMs() - (conn.lastOfferProcessedAt || 0)
    return Boolean(conn.answerSentForLastOffer && elapsed < DUPLICATE_OFFER_COOLDOWN_MS)
  }

  async handleOffer(sinhVienId, offerData) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn || conn.disposed) return

    let diagnostics
    let remoteDescription
    try {
      if (offerData?.type !== 'offer') {
        throw new Error('payload phải là object RTCSessionDescriptionInit có type="offer".')
      }
      const prepared = await this.prepareRemoteDescription(offerData, `Offer nhận từ Sinh viên #${sId}`)
      diagnostics = prepared.diagnostics
      remoteDescription = prepared.description
      this.logSdpDiagnostics(`Receiver SV #${sId}`, 'incoming offer', diagnostics)
    } catch (err) {
      console.error(`[WebRTC Receiver] Offer không hợp lệ từ SV #${sId}: ${err.message}`, err.diagnostics || {})
      conn.onStateChange?.('failed')
      return
    }

    if (conn.disposed || this.connections.get(sId) !== conn) return

    if (this.shouldSkipDuplicateOffer(conn, diagnostics.checksum)) {
      this.debugLog(`Bỏ qua Offer trùng checksum trong cửa sổ bảo vệ từ SV #${sId}`)
      return
    }

    conn.attemptStarted = true
    conn.forceAcceptNextOffer = false
    const pc = await this.setupPeerConnection(sId)
    if (!pc || conn.disposed) return

    try {
      await pc.setRemoteDescription(this.createSessionDescription(remoteDescription))
      if (conn.disposed || conn.pc !== pc) {
        this.debugLog(`Bỏ qua Offer đến trễ của PeerConnection cũ SV #${sId}`)
        return
      }
      conn.hasRemoteOffer = true
      this.debugLog(`Đã setRemoteDescription(offer) cho SV #${sId}`)

      const answer = await pc.createAnswer()
      if (conn.disposed || conn.pc !== pc) return
      await pc.setLocalDescription(answer)
      if (conn.disposed || conn.pc !== pc) {
        this.debugLog(`Bỏ qua Answer của PeerConnection cũ SV #${sId}`)
        return
      }
      this.debugLog(`Đã tạo Answer cho SV #${sId}`)

      const localDescription = pc.localDescription
      const answerDiagnostics = await this.inspectSdp(localDescription, `Answer phía Giảng viên #${sId}`)
      this.logSdpDiagnostics(`Receiver SV #${sId}`, 'outgoing answer', answerDiagnostics)

      const answerPayload = typeof localDescription.toJSON === 'function'
        ? localDescription.toJSON()
        : { type: localDescription.type, sdp: localDescription.sdp }

      const answerSent = await this.sendSignal(sId, 'answer', answerPayload)
      if (!answerSent || conn.disposed || conn.pc !== pc) return

      conn.lastOfferChecksum = diagnostics.checksum
      conn.lastOfferProcessedAt = this.nowMs()
      conn.answerSentForLastOffer = true
      conn.seenOfferChecksums.add(diagnostics.checksum)
      if (conn.seenOfferChecksums.size > 8) {
        const oldest = conn.seenOfferChecksums.values().next().value
        conn.seenOfferChecksums.delete(oldest)
      }
      this.latencyTracker.mark(sId, 'offer_answer_completed')

      while (conn.pendingCandidates.length > 0 && !conn.disposed && conn.pc === pc) {
        const candidate = conn.pendingCandidates.shift()
        if (candidate?.candidate) {
          try {
            await pc.addIceCandidate(this.createIceCandidate(candidate))
          } catch (candErr) {
            console.warn('[WebRTC Receiver] Bỏ qua ICE candidate lỗi:', candErr.message)
          }
        }
      }
    } catch (err) {
      if (conn.disposed || conn.pc !== pc) {
        this.debugLog(`Bỏ qua lỗi từ PeerConnection cũ SV #${sId}: ${err.message}`)
        return
      }
      console.error(`[WebRTC Receiver] Lỗi xử lý Offer của SV #${sId}:`, err)
      conn.connectionState = 'failed'
      conn.onStateChange?.('failed')
    }
  }

  scheduleConnectionRecovery(sinhVienId, pc, conn) {
    const sId = Number(sinhVienId)
    if (conn.disposed || conn.recoveryTimer) return

    const isFailed = pc.connectionState === 'failed' || pc.iceConnectionState === 'failed'

    if (conn.recoveryCount >= MAX_RECOVERY_ATTEMPTS) {
      conn.connectionState = isFailed ? 'failed' : 'disconnected'
      conn.onStateChange?.(conn.connectionState)
      return
    }

    conn.connectionState = 'recovering'
    conn.onStateChange?.('recovering')

    conn.recoveryTimer = this.setTimeoutFn(() => {
      conn.recoveryTimer = null
      if (conn.disposed || conn.pc !== pc || this.connections.get(sId) !== conn) return
      const stillBroken =
        ['disconnected', 'failed'].includes(pc.connectionState) ||
        pc.iceConnectionState === 'failed'
      if (!stillBroken) return

      if (conn.recoveryCount >= MAX_RECOVERY_ATTEMPTS) {
        conn.connectionState = isFailed ? 'failed' : 'disconnected'
        conn.onStateChange?.(conn.connectionState)
        return
      }

      conn.recoveryCount++
      this.closePeerConnection(sId)
      this.sendRequestOfferWithRetry(sId, { restart: true, isRecovery: true })
    }, isFailed ? 1000 : 4000)
  }

  async handleRemoteCandidate(sinhVienId, candidateData) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn || conn.disposed || !candidateData?.candidate) return

    try {
      if (conn.pc?.remoteDescription) {
        await conn.pc.addIceCandidate(this.createIceCandidate(candidateData))
      } else {
        conn.pendingCandidates.push(candidateData)
      }
    } catch (err) {
      console.warn(`[WebRTC Receiver] Lỗi thêm ICE Candidate của SV #${sId}:`, err.message)
    }
  }

  async sendSignal(sinhVienId, type, data) {
    if (!this.phienId || !sinhVienId) return false
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)

    try {
      return await postWebRtcSignal(
        this.api,
        {
          phienId: this.phienId,
          sinhVienId: sId,
          type,
          data,
        },
        {
          setTimeoutFn: this.setTimeoutFn,
          isStillValid: () => Boolean(this.phienId && (!conn || !conn.disposed)),
        }
      )
    } catch (err) {
      console.warn(`[WebRTC Receiver] Lỗi gửi signal '${type}' tới SV #${sId}:`, err.message)
      return false
    }
  }

  updateStudentAttemptState(sinhVienId, attemptStarted) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn || conn.disposed) return
    const nextStarted = Boolean(attemptStarted)
    if (conn.attemptStarted === nextStarted) return
    conn.attemptStarted = nextStarted
    if (nextStarted && conn.subscribed && ['not_started', 'waiting'].includes(conn.connectionState)) {
      conn.retryCount = 0
      this.sendRequestOfferWithRetry(sId, { restart: false, isRecovery: false })
    }
  }

  retryStudent(sinhVienId) {
    const sId = Number(sinhVienId)
    this.debugLog(`Thủ công yêu cầu kết nối lại SV #${sId}...`)
    const conn = this.connections.get(sId)
    if (!conn || conn.disposed || !conn.subscribed) {
      conn?.onStateChange?.('failed')
      return false
    }
    conn.attemptStarted = true
    conn.retryCount = 0
    conn.recoveryCount = 0
    this.closePeerConnection(sId)
    this.sendRequestOfferWithRetry(sId, { restart: true, isRecovery: false })
    return true
  }

  closePeerConnection(sinhVienId, { preserveOfferDedupe = false, preservePendingCandidates = false } = {}) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    conn?.candidateBatcher?.clear()
    if (conn?.pc) {
      conn.pc.onicecandidate = null
      conn.pc.onicegatheringstatechange = null
      conn.pc.ontrack = null
      conn.pc.onconnectionstatechange = null
      conn.pc.oniceconnectionstatechange = null
      conn.pc.close()
      conn.pc = null
    }
    if (conn) {
      this.clearTimeoutFn(conn.recoveryTimer)
      conn.recoveryTimer = null
      if (!preservePendingCandidates) {
        conn.pendingCandidates = []
      }
      conn.hasRemoteOffer = false
      conn.answerSentForLastOffer = false
      if (!preserveOfferDedupe) {
        conn.seenOfferChecksums.clear()
        conn.lastOfferChecksum = null
        conn.lastOfferProcessedAt = 0
      }
      if (conn.connectionState !== 'camera_stopped') {
        conn.connectionState = 'disconnected'
      }
    }
  }

  stopWatching(sinhVienId) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn) return

    conn.disposed = true
    this.clearTimeoutFn(conn.retryTimer)
    this.clearTimeoutFn(conn.negotiationTimer)
    conn.retryTimer = null
    conn.negotiationTimer = null
    this.closePeerConnection(sId)

    if (conn.channel) {
      if (conn.signalHandler && typeof conn.channel.stopListening === 'function') {
        conn.channel.stopListening('.webrtc.signal', conn.signalHandler)
      }
      if (conn.channelEntry) {
        if (conn.subscribedCallback) {
          conn.channelEntry.subscribedCallbacks.delete(conn.subscribedCallback)
        }
        if (conn.errorCallback) {
          conn.channelEntry.errorCallbacks.delete(conn.errorCallback)
        }
      }
      this.releaseChannel(conn.channelName)
      conn.channel = null
      conn.channelEntry = null
    }

    this.connections.delete(sId)
  }

  stopAll() {
    this.unbindWsReconnectListeners()

    for (const [studentId, subscription] of [...this.sessionAlertSubscriptions.entries()]) {
      subscription.channel.stopListening('.exam.violation', subscription.violationHandler)
      subscription.channel.stopListening('.exam.protection-alert', subscription.protectionHandler)
      this.releaseChannel(subscription.channelName)
      this.sessionAlertSubscriptions.delete(studentId)
    }
    this.sessionAlertHandler = null

    for (const sId of [...this.connections.keys()]) {
      this.stopWatching(sId)
    }
    this.connections.clear()
    this.phienId = null
  }
}
