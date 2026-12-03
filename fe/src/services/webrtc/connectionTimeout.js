const TERMINAL_PEER_STATES = new Set(['failed', 'closed'])

/**
 * A UI wait timeout is not a WebRTC failure by itself. Only explicit terminal
 * peer states should move the tile to its failed state; all other states remain
 * visible as a slow negotiation until WebRTC reports a real state transition.
 */
export function getConnectionTimeoutStatus(peerConnectionState) {
  return TERMINAL_PEER_STATES.has(peerConnectionState)
    ? 'failed'
    : 'connecting_slow'
}
