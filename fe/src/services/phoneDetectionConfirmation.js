/**
 * Confirm a phone observation across nearby, monotonic video detections.
 * The detector confidence cut-off stays owned by MediaPipe configuration;
 * this module only debounces temporal noise and rejects out-of-order results.
 */
export function createPhoneDetectionConfirmation({
  requiredHits = 2,
  historySize = 3,
  windowMs = 600,
  minimumSpanMs = 1,
  maximumGapMs = 600,
  resetAfterMs = 2000,
} = {}) {
  let history = []
  let lastTimestamp = -Infinity
  let lastPositiveAt = null
  let confirmed = false

  function reset() {
    history = []
    lastTimestamp = -Infinity
    lastPositiveAt = null
    confirmed = false
  }

  function observe(hasPhone, timestamp) {
    const at = Number(timestamp)
    if (!Number.isFinite(at) || at <= lastTimestamp) {
      return { confirmed, ignored: true, episodeEnded: false, newlyConfirmed: false, firstPositiveAt: null }
    }
    lastTimestamp = at

    if (lastPositiveAt !== null && at - lastPositiveAt > resetAfterMs) {
      history = []
      const episodeEnded = confirmed
      confirmed = false
      lastPositiveAt = null
      if (hasPhone) {
        history.push({ at, hasPhone: true })
        lastPositiveAt = at
      } else {
        history.push({ at, hasPhone: false })
      }
      return { confirmed, ignored: false, episodeEnded, newlyConfirmed: false, firstPositiveAt: null }
    }

    history.push({ at, hasPhone: Boolean(hasPhone) })
    history = history.filter(sample => at - sample.at <= windowMs).slice(-historySize)

    if (hasPhone) lastPositiveAt = at

    const wasConfirmed = confirmed
    if (!confirmed) {
      const positives = history.filter(sample => sample.hasPhone)
      if (positives.length >= requiredHits) {
        const span = positives.at(-1).at - positives[0].at
        const gapsAreClose = positives.slice(1).every((sample, index) =>
          sample.at - positives[index].at <= maximumGapMs
        )
        if (span >= minimumSpanMs && gapsAreClose) confirmed = true
      }
    }

    let episodeEnded = false
    if (confirmed && !hasPhone && lastPositiveAt !== null && at - lastPositiveAt >= resetAfterMs) {
      confirmed = false
      history = []
      lastPositiveAt = null
      episodeEnded = true
    }

    const positives = history.filter(sample => sample.hasPhone)
    return {
      confirmed,
      ignored: false,
      episodeEnded,
      newlyConfirmed: !wasConfirmed && confirmed,
      firstPositiveAt: confirmed ? positives[0]?.at ?? null : null,
    }
  }

  return { observe, reset }
}

/** Keep the target cadence at 200 ms while bounding detector duty cycle near 50%. */
export function calculatePhoneDetectionSchedule(inferenceMs, {
  baseIntervalMs = 200,
  maximumIntervalMs = 600,
  targetDutyCycle = 0.5,
} = {}) {
  const inference = Math.max(0, Number(inferenceMs) || 0)
  const targetIntervalMs = Math.min(
    maximumIntervalMs,
    Math.max(baseIntervalMs, inference / targetDutyCycle),
  )
  // Synchronous inference cannot start another detection before it finishes.
  // Keep the configured target capped, but report the achievable interval too.
  const effectiveIntervalMs = Math.max(targetIntervalMs, inference)
  const estimatedTwoHitLatencyMs = effectiveIntervalMs + inference
  return {
    targetIntervalMs,
    effectiveIntervalMs,
    delayAfterInferenceMs: Math.max(0, effectiveIntervalMs - inference),
    estimatedDutyCycle: effectiveIntervalMs > 0 ? Math.min(1, inference / effectiveIntervalMs) : 0,
    estimatedTwoHitLatencyMs,
    exceedsTargetWindow: estimatedTwoHitLatencyMs > maximumIntervalMs,
  }
}

export function isSameVideoFrame(capturedTime, currentTime) {
  return Number.isFinite(Number(capturedTime))
    && Number.isFinite(Number(currentTime))
    && Number(capturedTime) === Number(currentTime)
}

export function isNewVideoFrame(currentTime, previousTime) {
  return Number.isFinite(Number(currentTime))
    && Number(currentTime) !== Number(previousTime)
}
