export const CAMERA_CONNECTING_TIMEOUT_MS = 20000
export const CAMERA_RECOVERY_TIMEOUT_MS = 18000

/**
 * Xác định trạng thái hiển thị của ô camera Sinh viên dựa trên trạng thái PeerConnection,
 * việc Sinh viên đã tham gia lượt làm bài hay chưa, và bằng chứng video thực tế.
 */
export function resolveCameraUiStatus({
  attemptStarted = true,
  peerState = 'waiting',
  hasLiveTrack = false,
  hasUnmutedTrack = false,
  hasVideoPlayback = false,
  hasTimedOut = false,
} = {}) {
  if (peerState === 'camera_stopped') return 'camera_stopped'
  if (peerState === 'not_started') return 'not_started'

  if (peerState === 'connected') {
    if (hasLiveTrack && hasUnmutedTrack && hasVideoPlayback) {
      return 'connected'
    }
    if (hasTimedOut) {
      return attemptStarted ? 'disconnected' : 'not_started'
    }
    return hasVideoPlayback ? 'recovering' : 'connecting'
  }

  if (peerState === 'camera_ready') {
    return hasTimedOut ? (attemptStarted ? 'disconnected' : 'not_started') : 'camera_ready'
  }

  if (peerState === 'waiting') {
    return attemptStarted ? 'waiting' : 'not_started'
  }

  if (peerState === 'recovering') {
    return hasTimedOut ? 'disconnected' : 'recovering'
  }

  if (peerState === 'connecting') {
    if (!attemptStarted && hasTimedOut) {
      return 'not_started'
    }
    return hasTimedOut ? 'disconnected' : 'connecting'
  }

  if (peerState === 'failed') {
    return attemptStarted ? 'failed' : 'not_started'
  }

  return attemptStarted ? 'disconnected' : 'not_started'
}
