import test from 'node:test'
import assert from 'node:assert/strict'
import { getConnectionTimeoutStatus } from '../src/services/webrtc/connectionTimeout.js'

test('a connecting UI timeout does not mark a non-terminal peer as failed', () => {
  for (const state of [undefined, 'new', 'connecting', 'checking', 'disconnected', 'connected']) {
    assert.equal(getConnectionTimeoutStatus(state), 'connecting_slow', `peer state ${state}`)
  }
})

test('only failed or closed peer states end the connecting UI as failed', () => {
  assert.equal(getConnectionTimeoutStatus('failed'), 'failed')
  assert.equal(getConnectionTimeoutStatus('closed'), 'failed')
})
