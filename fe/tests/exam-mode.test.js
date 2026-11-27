import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cameraRequiredForExam,
  EXAM_MODE_LAB_NO_CAMERA,
  EXAM_MODE_HYBRID_PC_LAPTOP,
  EXAM_MODE_ONLINE_CAMERA_REQUIRED,
  DEVICE_MODE_LAPTOP,
  DEVICE_MODE_LAB_PC,
  normalizeExamMode,
} from '../src/services/examMode.js'

test('only the explicit lab mode disables camera; missing and unknown legacy values keep camera required', () => {
  assert.equal(normalizeExamMode(EXAM_MODE_LAB_NO_CAMERA), EXAM_MODE_LAB_NO_CAMERA)
  assert.equal(normalizeExamMode(EXAM_MODE_ONLINE_CAMERA_REQUIRED), EXAM_MODE_ONLINE_CAMERA_REQUIRED)
  assert.equal(normalizeExamMode(EXAM_MODE_HYBRID_PC_LAPTOP), EXAM_MODE_HYBRID_PC_LAPTOP)
  assert.equal(normalizeExamMode(undefined), EXAM_MODE_ONLINE_CAMERA_REQUIRED)
  assert.equal(normalizeExamMode('unknown-mode'), EXAM_MODE_ONLINE_CAMERA_REQUIRED)
  assert.equal(cameraRequiredForExam({ hinhThucKiemTra: EXAM_MODE_LAB_NO_CAMERA }), false)
  assert.equal(cameraRequiredForExam({ hinhThucKiemTra: EXAM_MODE_ONLINE_CAMERA_REQUIRED }), true)
  assert.equal(cameraRequiredForExam({}), true)
  assert.equal(cameraRequiredForExam({ hinhThucKiemTra: EXAM_MODE_HYBRID_PC_LAPTOP }), false)
  assert.equal(cameraRequiredForExam({ hinhThucKiemTra: EXAM_MODE_HYBRID_PC_LAPTOP, hinhThucThamGia: DEVICE_MODE_LAPTOP }), true)
  assert.equal(cameraRequiredForExam({ hinhThucKiemTra: EXAM_MODE_HYBRID_PC_LAPTOP, hinhThucThamGia: DEVICE_MODE_LAB_PC }), false)
})
