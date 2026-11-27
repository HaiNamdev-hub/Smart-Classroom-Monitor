export const EXAM_MODE_ONLINE_CAMERA_REQUIRED = 'ONLINE_CAMERA_REQUIRED'
export const EXAM_MODE_LAB_NO_CAMERA = 'LAB_NO_CAMERA'
export const EXAM_MODE_HYBRID_PC_LAPTOP = 'HYBRID_PC_LAPTOP'
export const DEVICE_MODE_LAPTOP = 'LAPTOP'
export const DEVICE_MODE_LAB_PC = 'LAB_PC'

export function normalizeExamMode(value) {
  return [EXAM_MODE_LAB_NO_CAMERA, EXAM_MODE_HYBRID_PC_LAPTOP].includes(value)
    ? value
    : EXAM_MODE_ONLINE_CAMERA_REQUIRED
}

export function cameraRequiredForExam(examOrMode, deviceChoice = null) {
  const value = typeof examOrMode === 'string'
    ? examOrMode
    : examOrMode?.hinhThucKiemTra
  const mode = normalizeExamMode(value)
  if (mode === EXAM_MODE_LAB_NO_CAMERA) return false
  if (mode === EXAM_MODE_HYBRID_PC_LAPTOP) {
    const choice = deviceChoice || (typeof examOrMode === 'object' ? examOrMode?.hinhThucThamGia : null)
    return choice === DEVICE_MODE_LAPTOP
  }
  return true
}
