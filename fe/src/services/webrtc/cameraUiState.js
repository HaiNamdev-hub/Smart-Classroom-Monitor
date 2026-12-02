export const CAMERA_CONNECTING_TIMEOUT_MS = 20000
export const CAMERA_RECOVERY_TIMEOUT_MS = 18000

/**
 * Xác định trạng thái hiển thị của ô camera Sinh viên dựa trên trạng thái PeerConnection
 * và bằng chứng thực tế từ MediaStreamTrack / thẻ <video>.
 */
export function resolveCameraUiStatus({
  peerState = 'waiting',
  hasLiveTrack = false,
  hasUnmutedTrack = false,
  hasVideoPlayback = false,
  hasTimedOut = false,
} = {}) {
  if (peerState === 'camera_stopped') return 'camera_stopped'
  if (peerState === 'waiting') return 'waiting'

  if (peerState === 'connected') {
    if (hasLiveTrack && hasUnmutedTrack && hasVideoPlayback) {
      return 'connected'
    }
    if (hasTimedOut) {
      return 'disconnected'
    }
    return hasVideoPlayback ? 'recovering' : 'connecting'
  }

  if (peerState === 'recovering') {
    return hasTimedOut ? 'disconnected' : 'recovering'
  }

  if (peerState === 'connecting') {
    return hasTimedOut ? 'disconnected' : 'connecting'
  }

  if (peerState === 'failed') return 'failed'
  return 'disconnected'
}
