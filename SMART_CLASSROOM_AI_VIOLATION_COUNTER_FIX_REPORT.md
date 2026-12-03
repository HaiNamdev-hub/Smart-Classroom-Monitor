# Smart Classroom Monitor — AI Violation Counter Synchronization Fix

**Date:** 2026-12-03 (Asia/Saigon)  
**Status:** Root cause confirmed against read-only database state; backend API fix and a regression feature test added. No browser/manual PASS is claimed.

## Root cause

The faulty path was the lecturer's session-detail API polling, not the AI payload validator. `chiTietPhien()` set a session-level `$cameraRequired` only when the exam mode was `ONLINE_CAMERA_REQUIRED`. For a `HYBRID_PC_LAPTOP` exam this was false, even when a specific student had a persisted `LAPTOP` choice and an active attempt. The method then skipped loading `canh_bao_camera` rows entirely. It returned zero for that student's camera and phone counts, and the lecturer page's periodic API refresh replaced the correct state with those zeros. Tab violations were unaffected because their query is unconditional.

This exactly explains the reported split: tab count remained 1 while camera and phone counts showed 0, despite camera streaming. The frontend event helper requires three valid cumulative counters, but the camera event class supplies all three as typed integers. Its validation is not the cause in source. The frontend can apply a delivered camera broadcast, but an API poll afterward could reset the counts because the API response was wrong.

## Evidence from read-only database checks

Using the existing cached Laravel MySQL connection, I ran only `SELECT` statements. The active dataset included:

- Session 18 / assignment 26, mode `HYBRID_PC_LAPTOP`.
- Student profile 9 had an active attempt (attempt ID 2) and a stored `LAPTOP` device choice.
- For that profile/assignment, `canh_bao_camera` contained two `phat_hien_dien_thoai` rows and two other camera-warning rows.
- `vi_pham_kiem_tra` contained one `roi_tab` row.

Thus the persisted database counts are **tab 1, camera 2, phone 2**. The existing teacher endpoint would have selected `cameraRequired=false` for the session mode, skipped its camera query, but still selected the tab row. These database observations reflect the current database at audit time; they do not independently prove what was on the network during the user's earlier manual run.

## Flow comparison

| Stage | Tab leave | Camera / phone warning |
|---|---|---|
| Student API | `POST .../roi-tab`, event UUID | `POST .../canh-bao-camera`, event UUID + `loaiCanhBao` |
| Validation and identity | Resolves authenticated student profile and active assignment/attempt | Resolves the same student profile and attempt; camera mode/device choice is checked |
| Persistence | Inserts one `vi_pham_kiem_tra` row, de-duplicates by `event_id` | Inserts one `canh_bao_camera` row, de-duplicates by unique `event_id` |
| Counter source | Counts persisted tab rows | Counts persisted phone type separately from other camera warning types |
| Student response | Returns all three cumulative counters | Returns all three cumulative counters; frontend `applyViolationState()` applies them |
| Broadcast | `CanhBaoExamEvent`, after commit | Same `CanhBaoExamEvent`, after commit |
| Event contract | `phienId`, profile `sinhVienId`, `eventId`, all three counters, lock fields | Same fields and types; counter values reflect post-insert totals |
| Teacher listener | Same `watchSessionAlerts` private per-student subscription and helper | Same subscription and helper |
| API polling before fix | Tab query always ran and returned 1 | Camera query was skipped for HYBRID, so it returned 0/0 and overwrote camera/phone counts |

Source review did not find an event field-name or numeric/string difference between these three event paths. `CanhBaoExamEvent::broadcastWith()` declares all three cumulative count fields; the `SinhVienCanhBaoCameraController` passes all three counts after the insert. Camera and phone have distinct warning types and are counted separately. Their event IDs are generated with `crypto.randomUUID()` at the student client; the server validates UUIDs and persists them as unique IDs. No event-ID collision was indicated by source or the database rows inspected.

The camera endpoint uses `$baiTapId` and the authenticated profile ID for persistence and computes counts by that pair. The teacher API uses the session's `bai_tap_id` and the same profile IDs. The live database rows matched those keys. The session-detail endpoint returns counters; it does not filter counter rows by attempt ID. Attempt ID was verified as active for the reported student.

## Code references and changes

- Root cause and fix: [`GiangVienApiController.php`](/F:/Smart%20Classroom%20Monitor/be/app/Http/Controllers/GiangVienApiController.php:1141), `chiTietPhien()`.
  - Previously, line 1141 used `$cameraRequired = $examMode === ExamMode::ONLINE_CAMERA_REQUIRED`; lines 1196 and 1327 used that session-wide flag to gate camera-record retrieval and recent camera alerts.
  - The fix adds `$hasCameraParticipants` at line 1166: camera data is available for a camera-required exam, or for a hybrid exam containing at least one persisted `LAPTOP` choice. The counter query uses this flag at line 1200; camera recent-alert data is no longer suppressed for a hybrid session with camera participants at line 1331.
  - Per-student `studentCameraRequired` remains based on the student's persisted hybrid device choice. The session-level `phien.yeuCauCamera` remains false for a hybrid exam, avoiding a false claim that every participant needs a camera.
- Regression coverage: [`ExamModeTest.php`](/F:/Smart%20Classroom%20Monitor/be/tests/Feature/ExamModeTest.php:127) adds a test with a hybrid laptop attempt, two phone rows, two other camera rows, and one tab row. It asserts the teacher API returns 1/2/2 while preserving the session-level camera flag false and the student's camera flag true.
- Pre-edit backup of the backend controller: `C:\Users\Nam\AppData\Local\Temp\SmartClassroomAiViolationCounter_20261203\GiangVienApiController.php`. SHA-256 before editing: `87F34F673F0035DBC9B4B14ED4D8E5D04207A3BCD77131F5AFE3FE91D3E70CFB`.

No changes were made to the event/helper contract, student AI, camera/WebRTC components, thresholds, lock logic, or polling cadence.

## Verification

- Read-only database checks confirmed the persisted `1 / 2 / 2` values above. No write query was issued.
- `php -l` passed for `GiangVienApiController.php` and `ExamModeTest.php`.
- `node --test tests/violation-counter-sync.test.js`: 20 passed, 0 failed. This validates the frontend snapshot helper only; it is not evidence of browser or Reverb delivery.
- `git diff --check` completed without errors.
- The new Laravel feature regression test was **not executed**. This test uses Laravel `RefreshDatabase`, which runs migrations; the request explicitly prohibits running migrations. No Artisan command, seed, migration, browser automation, or load test was run. Production build was not run.
- No live HTTP response or WebSocket frame was captured during this audit. Network delivery and the user's physical camera flow remain for manual verification.

## Manual verification guide

1. Restart/reload the existing Laravel backend and Vue frontend using the project's normal local development commands, then hard-refresh the lecturer page and student exam page. This change is source code; an already-running PHP process/Vite bundle may otherwise still be serving the prior version. Do not run migrations or seeders.
2. Open the lecturer's active session detail page for the hybrid exam. In DevTools → Network, enable **Preserve log**. Confirm the `chi-tiet` response reports `data.phien.hinhThucKiemTra = HYBRID_PC_LAPTOP`, session-level `yeuCauCamera = false`, and the selected laptop student's `yeuCauCamera = true`.
3. On the student laptop, trigger one camera warning that is not phone detection (face missing or multiple faces, following the app's confirmation delay). In Network, inspect `POST /api/sinh-vien/bai-kiem-tra/{baiTapId}/canh-bao-camera`: expect HTTP 200 and `data.eventAccepted=true`; check `data.soLanCamera` increments by exactly one while `data.soLanDienThoai` stays unchanged.
4. Trigger one confirmed phone warning. Expect the same endpoint to return HTTP 200, `eventAccepted=true`, `data.soLanDienThoai` increment by exactly one, and `data.soLanCamera` unchanged.
5. In DevTools → Network → WS, select the Reverb/Pusher connection and inspect frames for the student's private `exam-monitor.{sessionId}.student.{studentProfileId}` channel and `.exam.violation`. Verify `phienId`, profile `sinhVienId`, unique `eventId`, and all three cumulative counters match the POST response. In the lecturer page's next `chi-tiet` response (including after the normal poll interval), verify values remain aligned with the POST/database snapshot rather than returning to zero.
6. Expected result for the supplied example, if those persisted violations remain present: Student and lecturer both display tab **1/3**, other camera **2/5**, phone **2/3**. This is an expected check, not a claimed PASS.

If it still fails, capture the status/body of both camera POST responses, the following `chi-tiet` response's session mode and student counter fields, and the WebSocket `.exam.violation` frame. These distinguish: rejected/unpersisted AI warning, event delivery/identity mismatch, and a later polling response mismatch. Avoid sharing auth tokens or cookies.

## Remaining risk and scope confirmation

No in-browser test verified video continuity or PeerConnection identity; the backend change does not touch camera components or WebRTC state. No AI algorithm, threshold, confirmation rule, attempt policy, exam mode, autosave, submission, or lock threshold was modified. Existing working changes were preserved. No `.env`, database, schema, dependency, migration, or production configuration changed. No commit, push, pull, merge, reset, or deploy occurred. Manual camera/phone verification remains pending from the user.
