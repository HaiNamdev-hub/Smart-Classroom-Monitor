import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculatePhoneDetectionSchedule,
  createPhoneDetectionConfirmation,
  isNewVideoFrame,
  isSameVideoFrame,
} from '../src/services/phoneDetectionConfirmation.js'

test('a single noisy detection never confirms even when followed by negative samples', () => {
  const confirmation = createPhoneDetectionConfirmation()
  assert.equal(confirmation.observe(true, 0).confirmed, false)
  assert.equal(confirmation.observe(false, 200).confirmed, false)
  assert.equal(confirmation.observe(false, 400).confirmed, false)
})

test('two positive detections in a three-sample window confirm within 600ms', () => {
  const confirmation = createPhoneDetectionConfirmation()
  assert.equal(confirmation.observe(true, 1000).confirmed, false)
  assert.equal(confirmation.observe(false, 1200).confirmed, false)
  const secondPositive = confirmation.observe(true, 1400)
  assert.equal(secondPositive.confirmed, true)
  assert.equal(secondPositive.newlyConfirmed, true)
  assert.equal(secondPositive.firstPositiveAt, 1000)
  assert.equal(confirmation.observe(true, 1600).newlyConfirmed, false)
})

test('out-of-order stale detector results are ignored', () => {
  const confirmation = createPhoneDetectionConfirmation()
  confirmation.observe(true, 1000)
  confirmation.observe(false, 1100)
  const stale = confirmation.observe(true, 1050)
  assert.equal(stale.ignored, true)
  assert.equal(stale.confirmed, false)
  assert.equal(confirmation.observe(true, 1300).confirmed, true)
})

test('a detection result is discarded when video advanced during inference', () => {
  assert.equal(isSameVideoFrame(12.5, 12.5), true)
  assert.equal(isSameVideoFrame(12.5, 12.54), false)
  assert.equal(isSameVideoFrame(Number.NaN, 12.5), false)
  assert.equal(isNewVideoFrame(12.5, 12.4), true)
  assert.equal(isNewVideoFrame(12.5, 12.5), false)
})

test('a confirmed episode clears only after the configured no-detection cooldown', () => {
  const confirmation = createPhoneDetectionConfirmation()
  confirmation.observe(true, 0)
  assert.equal(confirmation.observe(true, 200).confirmed, true)
  assert.equal(confirmation.observe(false, 400).confirmed, true)
  assert.equal(confirmation.observe(false, 1900).confirmed, true)
  const reset = confirmation.observe(false, 2201)
  assert.equal(reset.confirmed, false)
  assert.equal(reset.episodeEnded, true)
  assert.equal(confirmation.observe(true, 2400).confirmed, false)
})

test('adaptive schedule reports target cadence, duty cycle, and achievable latency', () => {
  const fast = calculatePhoneDetectionSchedule(80)
  assert.equal(fast.targetIntervalMs, 200)
  assert.equal(fast.delayAfterInferenceMs, 120)
  assert.equal(fast.estimatedDutyCycle, 0.4)
  assert.equal(fast.exceedsTargetWindow, false)

  const slower = calculatePhoneDetectionSchedule(240)
  assert.equal(slower.targetIntervalMs, 480)
  assert.equal(slower.delayAfterInferenceMs, 240)
  assert.equal(slower.estimatedDutyCycle, 0.5)
  assert.equal(slower.exceedsTargetWindow, true)

  const withinTarget = calculatePhoneDetectionSchedule(200)
  assert.equal(withinTarget.estimatedTwoHitLatencyMs, 600)
  assert.equal(withinTarget.exceedsTargetWindow, false)

  const weakDevice = calculatePhoneDetectionSchedule(300)
  assert.equal(weakDevice.targetIntervalMs, 600)
  assert.equal(weakDevice.effectiveIntervalMs, 600)
  assert.equal(weakDevice.estimatedTwoHitLatencyMs, 900)
  assert.equal(weakDevice.exceedsTargetWindow, true)

  const inferenceSlowerThanWindow = calculatePhoneDetectionSchedule(700)
  assert.equal(inferenceSlowerThanWindow.targetIntervalMs, 600)
  assert.equal(inferenceSlowerThanWindow.effectiveIntervalMs, 700)
  assert.equal(inferenceSlowerThanWindow.delayAfterInferenceMs, 0)
  assert.equal(inferenceSlowerThanWindow.estimatedDutyCycle, 1)
  assert.equal(inferenceSlowerThanWindow.estimatedTwoHitLatencyMs, 1400)
  assert.equal(inferenceSlowerThanWindow.exceedsTargetWindow, true)
})
