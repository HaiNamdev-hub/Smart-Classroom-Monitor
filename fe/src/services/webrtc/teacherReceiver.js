import echo from '../reverb'
import api from '../api'
import { inspectSdp, logSdpDiagnostics, prepareRemoteDescription } from './sdpDiagnostics'
import { getRtcConfiguration } from './iceConfig'

// Log debug an toàn (không ghi token, không ghi full SDP)
function debugLog(...args) {
  if (import.meta.env.DEV) {
    console.log('[WebRTC Receiver Debug]', ...args)
  }
}

/**
 * Quản lý phía Giảng viên (WebRTC Receiver)
 * Nhận MediaStream trực tiếp từ nhiều Sinh viên trong một phiên thi
 */
export class TeacherReceiver {
  constructor(deps = {}) {
    this.echo = deps.echo || echo
    this.api = deps.api || api
    this.getRtcConfiguration = deps.getRtcConfiguration || getRtcConfiguration
    this.createPeerConnection = deps.createPeerConnection || ((config) => new RTCPeerConnection(config))
    this.createSessionDescription = deps.createSessionDescription || ((desc) => new RTCSessionDescription(desc))
    this.createIceCandidate = deps.createIceCandidate || ((cand) => new RTCIceCandidate(cand))
    this.createMediaStream = deps.createMediaStream || ((tracks) => new MediaStream(tracks))
    this.phienId = null
    this.connections = new Map()
    this.channelRefs = new Map()
    this.sessionAlertSubscriptions = new Map()
    this.sessionAlertHandler = null
  }

  setPhienId(phienId) {
    const nextId = Number(phienId)
    if (this.phienId && this.phienId !== nextId) this.stopAll()
    this.phienId = nextId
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
      for (const cb of [...entry.subscribedCallbacks]) cb()
    })
    channel.error?.((error) => {
      for (const cb of [...entry.errorCallbacks]) cb(error)
    })
    this.channelRefs.set(channelName, entry)
    return entry
  }

  releaseChannel(channelName) {
    const entry = this.channelRefs.get(channelName)
    if (!entry) return
    entry.references--
    if (entry.references <= 0) {
      this.echo.leave(channelName)
      this.channelRefs.delete(channelName)
    }
  }

  watchSessionAlerts(studentIds, onAlert) {
    if (!this.phienId) return
    this.sessionAlertHandler = onAlert
    const wanted = new Set(studentIds.map(Number))

    for (const [studentId, subscription] of this.sessionAlertSubscriptions) {
      if (wanted.has(studentId)) continue
      subscription.channel.stopListening('.exam.violation', subscription.violationHandler)
      subscription.channel.stopListening('.exam.protection-alert', subscription.protectionHandler)
      this.releaseChannel(subscription.channelName)
      this.sessionAlertSubscriptions.delete(studentId)
    }

    for (const studentId of wanted) {
      if (this.sessionAlertSubscriptions.has(studentId)) continue
      const channelName = `exam-monitor.${this.phienId}.student.${studentId}`
      const channel = this.retainChannel(channelName).channel
      const violationHandler = (event) => this.sessionAlertHandler?.(event)
      const protectionHandler = (event) => this.sessionAlertHandler?.({ ...event, canXemXet: true, daXacMinh: false })
      channel.listen('.exam.violation', violationHandler)
      channel.listen('.exam.protection-alert', protectionHandler)
      this.sessionAlertSubscriptions.set(studentId, { channelName, channel, violationHandler, protectionHandler })
    }
  }

  /**
   * Theo dõi webcam của một Sinh viên (chỉ khởi tạo kết nối P2P khi đủ điều kiện và camera sẵn sàng)
   */
  watchStudent(sinhVienId, { onTrack, onStateChange, onAlert, onCameraReady, eligible = true, autoConnect = false } = {}) {
    if (!this.phienId || !sinhVienId) {
      console.warn('[WebRTC Receiver] Thiếu phienId hoặc sinhVienId')
      return
    }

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
      seenOfferChecksums: new Set(),
      eligible: Boolean(eligible),
      autoConnect: Boolean(eligible && autoConnect),
      disposed: false,
      onTrack,
      onStateChange,
      onAlert,
      onCameraReady,
      connectionState: 'idle',
      retryTimer: null,
      recoveryTimer: null,
      retryCount: 0,
      subscribed: false,
    }

    this.connections.set(sId, conn)

    const channelName = `exam-monitor.${this.phienId}.student.${sId}`

    try {
      conn.channelName = channelName
      const entry = this.retainChannel(channelName)
      conn.channelEntry = entry
      conn.channel = entry.channel

      // Lắng nghe tín hiệu WebRTC từ Sinh viên
      conn.signalHandler = (event) => {
        if (conn.disposed || this.connections.get(sId) !== conn) return
        if (event?.senderRole !== 'student') return
        debugLog(`Nhận signal '${event.type}' từ SV #${sId}`)
        this.handleStudentSignal(sId, event)
      }
      conn.channel.listen('.webrtc.signal', conn.signalHandler)

      // Khi kênh đã xác thực và đăng ký thành công trên Reverb:
      // Chỉ gửi request_offer nếu Sinh viên đã vào thi và camera đã sẵn sàng.
      conn.subscribedCallback = () => {
        if (conn.disposed || this.connections.get(sId) !== conn) return
        debugLog(`Kênh đã subscribed thành công: ${channelName}`)
        conn.subscribed = true
        if (conn.eligible && conn.autoConnect) {
          this.sendRequestOfferWithRetry(sId, true)
        }
      }

      conn.errorCallback = (error) => {
        if (conn.disposed || this.connections.get(sId) !== conn) return
        conn.subscribed = false
        clearTimeout(conn.retryTimer)
        conn.retryTimer = null
        conn.connectionState = 'failed'
        console.error(`[WebRTC Receiver] Không subscribe được kênh SV #${sId}:`, error)
        conn.onStateChange?.('failed')
      }

      entry.subscribedCallbacks.add(conn.subscribedCallback)
      entry.errorCallbacks.add(conn.errorCallback)

      const isAlreadySubscribed =
        Boolean(entry.isSubscribed) ||
        conn.channel?.subscribed === true ||
        Boolean(conn.channel?.subscription?.subscribed)

      if (isAlreadySubscribed) {
        conn.subscribedCallback()
      }
    } catch (err) {
      console.error(`[WebRTC Receiver] Lỗi kết nối kênh SV #${sId}:`, err)
    }
  }

  updateWatchEligibility(sinhVienId, { eligible = true, autoConnect = false } = {}) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn || conn.disposed) return

    conn.eligible = Boolean(eligible)
    if (!conn.eligible) {
      conn.autoConnect = false
      clearTimeout(conn.retryTimer)
      conn.retryTimer = null
      conn.retryCount = 0
      this.closePeerConnection(sId)
      return
    }

    const nextAutoConnect = Boolean(autoConnect)
    if (nextAutoConnect && !conn.autoConnect) {
      conn.autoConnect = true
      if (conn.subscribed && !conn.pc && conn.connectionState !== 'connected') {
        conn.retryCount = 0
        this.sendRequestOfferWithRetry(sId, true)
      }
    } else if (!nextAutoConnect) {
      conn.autoConnect = false
    }
  }

  /**
   * Gửi request_offer kèm retry nếu Sinh viên chưa phản hồi
   */
  sendRequestOfferWithRetry(sinhVienId, restart = false) {
    const conn = this.connections.get(sinhVienId)
    if (!conn || conn.disposed || !conn.eligible) return

    clearTimeout(conn.retryTimer)
    conn.connectionState = 'connecting'
    conn.onStateChange?.('connecting')

    // Bắt đầu gửi yêu cầu Offer
    this.sendSignal(sinhVienId, 'request_offer', restart ? { restart: true } : null)

    // Nếu sau 4s chưa nhận được Offer hoặc P2P chưa connected, thử lại tối đa 3 lần
    if (conn.retryCount < 3 && conn.connectionState !== 'connected') {
      conn.retryTimer = setTimeout(() => {
        if (!conn.disposed && conn.eligible && conn.connectionState !== 'connected' && this.connections.has(sinhVienId)) {
          conn.retryCount++
          debugLog(`Retry gửi request_offer lần ${conn.retryCount} cho SV #${sinhVienId}`)
          this.sendRequestOfferWithRetry(sinhVienId, restart)
        }
      }, 4000)
    } else if (conn.connectionState !== 'connected') {
      conn.connectionState = 'disconnected'
      conn.onStateChange?.('disconnected')
    }
  }

  /**
   * Xử lý tín hiệu nhận được từ Sinh viên
   */
  async handleStudentSignal(sinhVienId, event) {
    const conn = this.connections.get(sinhVienId)
    if (!conn || conn.disposed) return

    const { type, data } = event

    switch (type) {
      case 'offer':
        if (!conn.eligible) return
        debugLog(`Đang xử lý Offer từ SV #${sinhVienId}`)
        clearTimeout(conn.retryTimer)
        conn.retryTimer = null
        conn.autoConnect = true
        conn.onCameraReady?.()
        conn.offerQueue = conn.offerQueue
          .then(() => this.handleOffer(sinhVienId, data))
          .catch((error) => console.error(`[WebRTC Receiver] Offer queue SV #${sinhVienId}:`, error))
        await conn.offerQueue
        break

      case 'candidate':
        if (!conn.eligible) return
        await this.handleRemoteCandidate(sinhVienId, data)
        break

      case 'camera_ready':
        if (!conn.eligible) return
        debugLog(`SV #${sinhVienId} camera sẵn sàng. Yêu cầu tạo Offer...`)
        conn.autoConnect = true
        conn.onCameraReady?.()
        if (typeof conn.onStateChange === 'function') {
          conn.onStateChange('connecting')
        }
        conn.retryCount = 0
        this.sendRequestOfferWithRetry(sinhVienId)
        break

      case 'camera_stopped':
        debugLog(`SV #${sinhVienId} camera đã tắt`)
        clearTimeout(conn.retryTimer)
        conn.retryTimer = null
        conn.retryCount = 0
        conn.autoConnect = false
        this.closePeerConnection(sinhVienId)
        if (typeof conn.onStateChange === 'function') {
          conn.onStateChange('camera_stopped')
        }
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
    const conn = this.connections.get(sinhVienId)
    if (!conn || conn.disposed || !conn.eligible) return null

    this.closePeerConnection(sinhVienId)
    const rtcConfig = await this.getRtcConfiguration()
    if (conn.disposed || !conn.eligible || this.connections.get(sinhVienId) !== conn) return null
    const pc = this.createPeerConnection({ iceServers: rtcConfig.iceServers })
    conn.pc = pc
    conn.pendingCandidates = []

    // Lắng nghe nhận remote video track từ Sinh viên
    pc.ontrack = (event) => {
      if (conn.disposed || conn.pc !== pc) return
      debugLog(`ĐÃ NHẬN remote video track từ SV #${sinhVienId}`)
      if (typeof conn.onTrack === 'function') {
        const remoteStream = event.streams?.[0] || this.createMediaStream([event.track])
        conn.onTrack(remoteStream)
      }
    }

    // ICE Candidate của Giảng viên gửi ngược lại Sinh viên
    pc.onicecandidate = (event) => {
      if (event.candidate && event.candidate.candidate) {
        this.sendSignal(sinhVienId, 'candidate', event.candidate.toJSON())
      }
    }

    // Theo dõi trạng thái kết nối P2P
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState
      debugLog(`P2P ConnectionState SV #${sinhVienId}: ${state}`)
      conn.connectionState = state

      if (state === 'connected') {
        clearTimeout(conn.retryTimer)
        clearTimeout(conn.recoveryTimer)
        conn.recoveryTimer = null
        conn.retryCount = 0
      } else if (state === 'disconnected' || state === 'failed') {
        this.scheduleConnectionRecovery(sinhVienId, pc, conn)
      }

      if (typeof conn.onStateChange === 'function') {
        conn.onStateChange(state)
      }
    }

    pc.oniceconnectionstatechange = () => {
      debugLog(`ICE ConnectionState SV #${sinhVienId}: ${pc.iceConnectionState}`)
    }

    return pc
  }

  /**
   * Xử lý Offer từ Sinh viên và tạo Answer phản hồi
   */
  async handleOffer(sinhVienId, offerData) {
    const conn = this.connections.get(sinhVienId)
    if (!conn) return

    let diagnostics
    let remoteDescription
    try {
      if (offerData?.type !== 'offer') {
        throw new Error('payload phải là object RTCSessionDescriptionInit có type="offer".')
      }
      const prepared = await prepareRemoteDescription(offerData, `Offer nhận từ Sinh viên #${sinhVienId}`)
      diagnostics = prepared.diagnostics
      remoteDescription = prepared.description
      logSdpDiagnostics(`Receiver SV #${sinhVienId}`, 'incoming offer', diagnostics)
    } catch (err) {
      console.error(`[WebRTC Receiver] Offer không hợp lệ từ SV #${sinhVienId}: ${err.message}`, err.diagnostics || {})
      conn.onStateChange?.('failed')
      return
    }

    if (conn.seenOfferChecksums.has(diagnostics.checksum)) {
      debugLog(`Bỏ qua Offer trùng checksum từ SV #${sinhVienId}`)
      return
    }

    const pc = await this.setupPeerConnection(sinhVienId)
    if (!pc) return

    try {
      // 1. Gán Remote Description (Offer của Sinh viên)
      await pc.setRemoteDescription(this.createSessionDescription(remoteDescription))
      if (conn.disposed || conn.pc !== pc) {
        debugLog(`Bỏ qua Offer đến trễ của PeerConnection cũ SV #${sinhVienId}`)
        return
      }
      debugLog(`Đã setRemoteDescription(offer) cho SV #${sinhVienId}`)

      // 2. Tạo Answer và gán Local Description NGAY LẬP TỨC
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      if (conn.disposed || conn.pc !== pc) {
        debugLog(`Bỏ qua Answer của PeerConnection cũ SV #${sinhVienId}`)
        return
      }
      debugLog(`Đã tạo Answer cho SV #${sinhVienId}`)

      // 3. Gửi Answer sang Sinh viên
      const localDescription = pc.localDescription
      const answerDiagnostics = await inspectSdp(localDescription, `Answer phía Giảng viên #${sinhVienId}`)
      logSdpDiagnostics(`Receiver SV #${sinhVienId}`, 'outgoing answer', answerDiagnostics)
      const answerSent = await this.sendSignal(sinhVienId, 'answer', localDescription.toJSON())
      if (!answerSent || conn.disposed || conn.pc !== pc) return
      conn.lastOfferChecksum = diagnostics.checksum
      conn.seenOfferChecksums.add(diagnostics.checksum)
      if (conn.seenOfferChecksums.size > 8) {
        const oldest = conn.seenOfferChecksums.values().next().value
        conn.seenOfferChecksums.delete(oldest)
      }

      // 4. Xả các ICE Candidate đến trước khi có Remote Description
      while (conn.pendingCandidates.length > 0) {
        const candidate = conn.pendingCandidates.shift()
        if (candidate && candidate.candidate) {
          try {
            await pc.addIceCandidate(this.createIceCandidate(candidate))
          } catch (candErr) {
            console.warn(`[WebRTC Receiver] Bỏ qua ICE candidate lỗi:`, candErr.message)
          }
        }
      }
    } catch (err) {
      if (conn.pc !== pc) {
        debugLog(`Bỏ qua lỗi từ PeerConnection cũ SV #${sinhVienId}: ${err.message}`)
        return
      }
      console.error(`[WebRTC Receiver] Lỗi xử lý Offer của SV #${sinhVienId}:`, err)
      if (typeof conn.onStateChange === 'function') {
        conn.onStateChange('failed')
      }
    }
  }

  scheduleConnectionRecovery(sinhVienId, pc, conn) {
    if (conn.disposed || !conn.eligible || conn.recoveryTimer || conn.retryCount >= 3) return
    conn.recoveryTimer = setTimeout(() => {
      conn.recoveryTimer = null
      if (conn.disposed || !conn.eligible || conn.pc !== pc || !['disconnected', 'failed'].includes(pc.connectionState)) return
      if (conn.retryCount >= 3) {
        conn.onStateChange?.('disconnected')
        return
      }
      conn.retryCount++
      this.closePeerConnection(sinhVienId)
      this.sendRequestOfferWithRetry(sinhVienId, true)
    }, pc.connectionState === 'failed' ? 1000 : 6000)
  }

  /**
   * Thêm ICE Candidate từ Sinh viên
   */
  async handleRemoteCandidate(sinhVienId, candidateData) {
    const conn = this.connections.get(sinhVienId)
    if (!conn || conn.disposed || !candidateData || !candidateData.candidate) return

    try {
      if (conn.pc && conn.pc.remoteDescription) {
        await conn.pc.addIceCandidate(this.createIceCandidate(candidateData))
      } else {
        conn.pendingCandidates.push(candidateData)
      }
    } catch (err) {
      console.warn(`[WebRTC Receiver] Lỗi thêm ICE Candidate của SV #${sinhVienId}:`, err.message)
    }
  }

  /**
   * Gửi tín hiệu signaling tới Sinh viên qua API Sanctum
   */
  async sendSignal(sinhVienId, type, data) {
    if (!this.phienId || !sinhVienId) return

    try {
      await this.api.post('/webrtc/signal', {
        phienId: this.phienId,
        sinhVienId,
        type,
        data,
      })
      return true
    } catch (err) {
      console.warn(`[WebRTC Receiver] Lỗi gửi signal '${type}' tới SV #${sinhVienId}:`, err.message)
      return false
    }
  }

  /**
   * Yêu cầu kết nối lại webcam của 1 sinh viên
   */
  retryStudent(sinhVienId) {
    debugLog(`Thủ công yêu cầu kết nối lại SV #${sinhVienId}...`)
    const conn = this.connections.get(sinhVienId)
    if (!conn || conn.disposed || !conn.subscribed) {
      conn?.onStateChange?.('failed')
      return false
    }
    conn.eligible = true
    conn.autoConnect = true
    conn.retryCount = 0
    this.closePeerConnection(sinhVienId)
    this.sendRequestOfferWithRetry(sinhVienId, true)
    return true
  }

  /**
   * Đóng PeerConnection của 1 sinh viên
   */
  closePeerConnection(sinhVienId) {
    const conn = this.connections.get(sinhVienId)
    if (conn?.pc) {
      conn.pc.onicecandidate = null
      conn.pc.ontrack = null
      conn.pc.onconnectionstatechange = null
      conn.pc.oniceconnectionstatechange = null
      conn.pc.close()
      conn.pc = null
    }
    if (conn) {
      clearTimeout(conn.recoveryTimer)
      conn.recoveryTimer = null
      conn.pendingCandidates = []
      conn.connectionState = 'disconnected'
    }
  }

  /**
   * Dừng theo dõi một Sinh viên
   */
  stopWatching(sinhVienId) {
    const sId = Number(sinhVienId)
    const conn = this.connections.get(sId)
    if (!conn) return

    conn.disposed = true
    clearTimeout(conn.retryTimer)
    conn.retryTimer = null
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

  /**
   * Dừng toàn bộ các kết nối khi Giảng viên thoát trang giám sát
   */
  stopAll() {
    for (const [studentId, subscription] of this.sessionAlertSubscriptions) {
      subscription.channel.stopListening('.exam.violation', subscription.violationHandler)
      subscription.channel.stopListening('.exam.protection-alert', subscription.protectionHandler)
      this.releaseChannel(subscription.channelName)
      this.sessionAlertSubscriptions.delete(studentId)
    }
    this.sessionAlertHandler = null
    for (const sId of this.connections.keys()) {
      this.stopWatching(sId)
    }
    this.connections.clear()
    this.phienId = null
  }
}

export default new TeacherReceiver()
