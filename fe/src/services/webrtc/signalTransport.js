const DEFAULT_RETRY_DELAYS_MS = [350, 900]

function parseRetryAfterMs(headers) {
  if (!headers) return null
  const raw = typeof headers.get === 'function'
    ? headers.get('retry-after')
    : (headers['retry-after'] ?? headers['Retry-After'])
  if (raw === undefined || raw === null || raw === '') return null

  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.max(Math.round(seconds * 1000), 100), 10000)
  }
  const timestamp = Date.parse(String(raw))
  if (Number.isFinite(timestamp)) {
    return Math.min(Math.max(timestamp - Date.now(), 100), 10000)
  }
  return null
}

function defaultSleep(ms, setTimeoutFn = globalThis.setTimeout.bind(globalThis)) {
  return new Promise((resolve) => setTimeoutFn(resolve, ms))
}

/**
 * Gửi request POST /webrtc/signal có retry backoff khi gặp HTTP 429 hoặc 503.
 */
export async function postWebRtcSignal(
  api,
  payload,
  {
    maxRetries = 2,
    retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
    isStillValid = () => true,
    setTimeoutFn = globalThis.setTimeout.bind(globalThis),
    onRetry = null,
  } = {}
) {
  let attempt = 0
  while (true) {
    if (!isStillValid()) return false
    try {
      await api.post('/webrtc/signal', payload)
      return true
    } catch (err) {
      const status = err?.response?.status
      const retryable = status === 429 || status === 503
      if (!retryable || attempt >= maxRetries || !isStillValid()) {
        throw err
      }
      const delayMs =
        parseRetryAfterMs(err?.response?.headers) ??
        retryDelaysMs[attempt] ??
        retryDelaysMs[retryDelaysMs.length - 1] ??
        900
      attempt++
      onRetry?.({ attempt, delayMs, status, type: payload?.type })
      await defaultSleep(delayMs, setTimeoutFn)
    }
  }
}

/**
 * Gom nhóm ICE candidates theo cửa sổ 60ms / tối đa 12 candidates mỗi HTTP request
 * để tránh chạm rate limit 429 khi nhiều thí sinh kết nối đồng thời.
 */
export function createCandidateBatcher({
  flushDelayMs = 60,
  maxBatchSize = 12,
  sendBatch,
  setTimeoutFn = globalThis.setTimeout.bind(globalThis),
  clearTimeoutFn = globalThis.clearTimeout.bind(globalThis),
} = {}) {
  let queue = []
  let timer = null
  let inFlight = Promise.resolve()

  function clearTimer() {
    if (timer !== null) {
      clearTimeoutFn(timer)
      timer = null
    }
  }

  function flushNow() {
    clearTimer()
    if (queue.length === 0) return inFlight

    const items = queue.splice(0, maxBatchSize)
    inFlight = inFlight
      .then(() => sendBatch(items))
      .catch(() => { })

    if (queue.length > 0) {
      scheduleFlush()
    }
    return inFlight
  }

  function scheduleFlush() {
    if (timer !== null) return
    timer = setTimeoutFn(() => {
      timer = null
      void flushNow()
    }, flushDelayMs)
  }

  return {
    enqueue(candidate) {
      if (!candidate?.candidate) return
      queue.push(candidate)
      if (queue.length >= maxBatchSize) {
        void flushNow()
        return
      }
      scheduleFlush()
    },
    flush() {
      return flushNow()
    },
    clear() {
      clearTimer()
      queue = []
    },
    size() {
      return queue.length
    },
  }
}

