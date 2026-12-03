const COUNTER_FIELDS = ['soLanViPham', 'soLanCamera', 'soLanDienThoai']
const MAX_SEEN_EVENT_IDS = 512

function readCounterSnapshot(event) {
  if (!event?.loaiCanhBao) return null

  const snapshot = {}
  for (const field of COUNTER_FIELDS) {
    const value = Number(event[field])
    if (!Number.isSafeInteger(value) || value < 0) return null
    snapshot[field] = value
  }
  return snapshot
}

function asSessionId(value) {
  const sessionId = Number(value)
  return Number.isSafeInteger(sessionId) && sessionId > 0 ? sessionId : null
}

export function createViolationCounterSync() {
  let currentSessionId = null
  let revision = 0
  const seenEventIds = new Set()

  function useSession(sessionId) {
    const normalized = asSessionId(sessionId)
    if (normalized === null) return null
    if (normalized !== currentSessionId) {
      currentSessionId = normalized
      revision = 0
      seenEventIds.clear()
    }
    return normalized
  }

  return {
    beginRefresh(sessionId) {
      if (useSession(sessionId) === null) return null
      return revision
    },

    applyBroadcast(sessionId, students, event) {
      const normalizedSessionId = useSession(sessionId)
      if (
        normalizedSessionId === null ||
        asSessionId(event?.phienId) !== normalizedSessionId
      ) return false

      const snapshot = readCounterSnapshot(event)
      const studentId = Number(event?.sinhVienId)
      if (!snapshot || !Number.isSafeInteger(studentId) || studentId <= 0) return false

      const student = students.find(item => Number(item.sinhVienId) === studentId)
      if (!student) return false

      const eventId = typeof event.eventId === 'string' ? event.eventId : ''
      if (eventId && seenEventIds.has(eventId)) return false
      if (eventId) {
        seenEventIds.add(eventId)
        if (seenEventIds.size > MAX_SEEN_EVENT_IDS) {
          seenEventIds.delete(seenEventIds.values().next().value)
        }
      }

      for (const field of COUNTER_FIELDS) {
        student[field] = Math.max(Number(student[field]) || 0, snapshot[field])
      }
      if (event.biKhoa === true) {
        student.biKhoa = true
        student.lyDoKhoa = event.lyDoKhoa || student.lyDoKhoa || null
      }

      revision++
      return true
    },

    mergeRefreshStudent(sessionId, requestRevision, previousStudent, apiStudent) {
      if (
        asSessionId(sessionId) !== currentSessionId ||
        requestRevision === revision ||
        !previousStudent ||
        Number(previousStudent.sinhVienId) !== Number(apiStudent.sinhVienId)
      ) return apiStudent

      const merged = { ...apiStudent }
      for (const field of COUNTER_FIELDS) {
        merged[field] = Math.max(Number(apiStudent[field]) || 0, Number(previousStudent[field]) || 0)
      }
      if (previousStudent.biKhoa === true) {
        merged.biKhoa = true
        merged.lyDoKhoa = previousStudent.lyDoKhoa || merged.lyDoKhoa || null
      }
      return merged
    },
  }
}
