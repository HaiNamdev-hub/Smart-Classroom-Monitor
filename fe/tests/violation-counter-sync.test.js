import test from 'node:test'
import assert from 'node:assert/strict'
import { createViolationCounterSync } from '../src/services/violationCounterSync.js'

function student(id = 7, overrides = {}) {
  return {
    sinhVienId: id,
    soLanViPham: 0,
    soLanCamera: 0,
    soLanDienThoai: 0,
    webcamStatus: 'waiting',
    daNopBai: false,
    biKhoa: false,
    ...overrides,
  }
}

function event(overrides = {}) {
  return {
    eventId: 'event-1',
    phienId: 10,
    sinhVienId: 7,
    loaiCanhBao: 'roi_tab',
    soLanViPham: 1,
    soLanCamera: 0,
    soLanDienThoai: 0,
    biKhoa: false,
    ...overrides,
  }
}

test('TC01: API zero-count snapshot starts at zero', () => {
  const sync = createViolationCounterSync()
  const base = student()
  sync.beginRefresh(10)
  const result = sync.mergeRefreshStudent(10, 0, null, base)
  assert.deepEqual([result.soLanViPham, result.soLanCamera, result.soLanDienThoai], [0, 0, 0])
})

test('TC02: an official tab violation applies the persisted counter snapshot once', () => {
  const sync = createViolationCounterSync()
  const target = student()
  assert.equal(sync.applyBroadcast(10, [target], event()), true)
  assert.equal(target.soLanViPham, 1)
})

test('TC03: an official camera warning updates the camera counter', () => {
  const sync = createViolationCounterSync()
  const target = student()
  assert.equal(sync.applyBroadcast(10, [target], event({ loaiCanhBao: 'khong_co_khuon_mat', soLanCamera: 1 })), true)
  assert.equal(target.soLanCamera, 1)
})

test('TC04: an official phone warning updates the phone counter', () => {
  const sync = createViolationCounterSync()
  const target = student()
  assert.equal(sync.applyBroadcast(10, [target], event({ loaiCanhBao: 'phat_hien_dien_thoai', soLanDienThoai: 1 })), true)
  assert.equal(target.soLanDienThoai, 1)
})

test('TC05: consecutive cumulative snapshots keep the latest correct counts', () => {
  const sync = createViolationCounterSync()
  const target = student()
  sync.applyBroadcast(10, [target], event({ soLanViPham: 1 }))
  sync.applyBroadcast(10, [target], event({ eventId: 'event-2', soLanViPham: 2, soLanCamera: 1 }))
  assert.deepEqual([target.soLanViPham, target.soLanCamera, target.soLanDienThoai], [2, 1, 0])
})

test('TC06: a poll that began before a broadcast cannot overwrite newer counters', () => {
  const sync = createViolationCounterSync()
  const requestRevision = sync.beginRefresh(10)
  const target = student()
  sync.applyBroadcast(10, [target], event({ soLanCamera: 1 }))
  const result = sync.mergeRefreshStudent(10, requestRevision, target, student(7))
  assert.equal(result.soLanCamera, 1)
})

test('TC07: a database snapshot restores persisted counters after lecturer reload', () => {
  const sync = createViolationCounterSync()
  const restored = student(7, { soLanViPham: 2, soLanCamera: 3, soLanDienThoai: 1 })
  const requestRevision = sync.beginRefresh(10)
  assert.deepEqual(sync.mergeRefreshStudent(10, requestRevision, null, restored), restored)
})

test('TC08: a new sync instance restores student counts from the API after student reload', () => {
  const sync = createViolationCounterSync()
  const persisted = student(7, { soLanViPham: 1, soLanCamera: 2, soLanDienThoai: 1 })
  const requestRevision = sync.beginRefresh(10)
  assert.deepEqual(sync.mergeRefreshStudent(10, requestRevision, null, persisted), persisted)
})

test('TC09: a post-reconnect API refresh accepts the database snapshot', () => {
  const sync = createViolationCounterSync()
  sync.beginRefresh(10)
  const requestRevision = sync.beginRefresh(10)
  const fromDatabase = student(7, { soLanViPham: 2 })
  assert.equal(sync.mergeRefreshStudent(10, requestRevision, null, fromDatabase).soLanViPham, 2)
})

test('TC10: paging leaves the same student object and its counters intact', () => {
  const sync = createViolationCounterSync()
  const target = student()
  sync.applyBroadcast(10, [target], event({ soLanViPham: 1 }))
  const pageStudents = [target]
  assert.equal(pageStudents[0].soLanViPham, 1)
})

test('TC11: simultaneous student events update only their matching student', () => {
  const sync = createViolationCounterSync()
  const first = student(7)
  const second = student(8)
  sync.applyBroadcast(10, [first, second], event({ soLanViPham: 1 }))
  sync.applyBroadcast(10, [first, second], event({
    eventId: 'event-8',
    sinhVienId: 8,
    soLanViPham: 0,
    soLanCamera: 1,
  }))
  assert.deepEqual([first.soLanViPham, first.soLanCamera], [1, 0])
  assert.deepEqual([second.soLanViPham, second.soLanCamera], [0, 1])
})

test('TC12: duplicate event IDs do not apply the snapshot twice', () => {
  const sync = createViolationCounterSync()
  const target = student()
  assert.equal(sync.applyBroadcast(10, [target], event({ soLanViPham: 1 })), true)
  assert.equal(sync.applyBroadcast(10, [target], event({ soLanViPham: 1 })), false)
  assert.equal(target.soLanViPham, 1)
})

test('TC13: a slow camera state does not gate an official violation update', () => {
  const sync = createViolationCounterSync()
  const target = student(7, { webcamStatus: 'connecting_slow' })
  assert.equal(sync.applyBroadcast(10, [target], event({ soLanViPham: 1 })), true)
  assert.equal(target.soLanViPham, 1)
  assert.equal(target.webcamStatus, 'connecting_slow')
})

test('TC14: a disconnected camera state does not gate an official violation update', () => {
  const sync = createViolationCounterSync()
  const target = student(7, { webcamStatus: 'disconnected' })
  assert.equal(sync.applyBroadcast(10, [target], event({ soLanCamera: 1 })), true)
  assert.equal(target.soLanCamera, 1)
  assert.equal(target.webcamStatus, 'disconnected')
})

test('TC15: counter synchronization does not replace the active peer connection', () => {
  const sync = createViolationCounterSync()
  const pc = { id: 'existing-peer' }
  const target = student(7, { peerConnection: pc })
  sync.applyBroadcast(10, [target], event({ soLanCamera: 1 }))
  assert.equal(target.peerConnection, pc)
})

test('TC16: a persisted threshold lock snapshot is synchronized without recalculating policy', () => {
  const sync = createViolationCounterSync()
  const target = student()
  sync.applyBroadcast(10, [target], event({ soLanViPham: 3, biKhoa: true, lyDoKhoa: 'roi_tab' }))
  assert.equal(target.biKhoa, true)
  assert.equal(target.lyDoKhoa, 'roi_tab')
  assert.equal(target.soLanViPham, 3)
})

test('TC17: session alert synchronization works independently of camera page mounting', () => {
  const sync = createViolationCounterSync()
  const students = [student(7), student(8)]
  assert.equal(sync.applyBroadcast(10, students, event({ soLanViPham: 1 })), true)
  assert.equal(students[0].soLanViPham, 1)
})

test('TC18: a non-camera exam can synchronize a tab violation snapshot with zero camera counts', () => {
  const sync = createViolationCounterSync()
  const target = student(7, { yeuCauCamera: false, webcamStatus: 'not_required' })
  assert.equal(sync.applyBroadcast(10, [target], event({ loaiCanhBao: 'roi_tab', soLanViPham: 1 })), true)
  assert.deepEqual([target.soLanViPham, target.soLanCamera, target.soLanDienThoai], [1, 0, 0])
})

test('TC19: a persisted count remains available after submission', () => {
  const sync = createViolationCounterSync()
  const target = student(7, { daNopBai: true, soLanCamera: 2 })
  const requestRevision = sync.beginRefresh(10)
  const apiStudent = student(7, { daNopBai: true, soLanCamera: 2 })
  assert.equal(sync.mergeRefreshStudent(10, requestRevision, target, apiStudent).soLanCamera, 2)
})

test('TC20: a temporary protection alert without persisted counters is not counted', () => {
  const sync = createViolationCounterSync()
  const target = student()
  const temporaryAlert = { eventId: 'review-1', phienId: 10, sinhVienId: 7, loaiSuKien: 'fullscreen_exit' }
  assert.equal(sync.applyBroadcast(10, [target], temporaryAlert), false)
  assert.deepEqual([target.soLanViPham, target.soLanCamera, target.soLanDienThoai], [0, 0, 0])
})
