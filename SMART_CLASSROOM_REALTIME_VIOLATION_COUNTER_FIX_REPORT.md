# Smart Classroom Monitor — Realtime Violation Counter Fix

**Date:** 2026-12-03 (Asia/Saigon)  
**Status:** Fix implemented; focused unit checks passed. Production build and browser/API integration verification are blocked by the current sandbox/runtime.

## Root cause

The Laravel warning path already persists an official violation, then broadcasts `CanhBaoExamEvent` after commit with cumulative database counts. The lecturer page already subscribes to `.exam.violation` through `teacherReceiver.watchSessionAlerts()`. The receiving function, `handleAlertReceived()` in `fe/src/components/GiangVien/GiamSatThi/index.vue`, only added an alert to `recentAlerts`; it did not apply `soLanViPham`, `soLanCamera`, `soLanDienThoai`, or the authoritative lock state to the reactive student object. The visible counter therefore waited for the 15-second session-detail poll.

There was also a race: silent polls are allowed to overlap. A detail response started before an event could arrive afterward and replace the current student list with an older counter snapshot. The page had no request ordering or event-revision check.

Selective webcam was not the root cause found in source review. `watchSessionAlerts()` remains a page-level subscription, independent of camera tile mounting and WebRTC state. The earlier version also contains this session alert watcher. `StudentCamera`'s `onAlert` callback is not invoked by `teacherReceiver`, but it is not the lecturer page's actual session alert path.

## Traced flow and evidence

1. Student monitoring submits a confirmed warning through the existing API.
2. `SinhVienCanhBaoCameraController.php:382-400` and `SinhVienKiemTraController.php:1278-1296` create/broadcast `CanhBaoExamEvent` after commit.
3. `be/app/Events/CanhBaoExamEvent.php:82-101` uses event alias `.exam.violation` and includes the session/student IDs, event ID, cumulative counters, and lock fields.
4. `fe/src/services/webrtc/teacherReceiver.js:74-93` subscribes to the per-student channel and forwards `.exam.violation` to the registered callback.
5. Before the fix, `handleAlertReceived()` validated the alert and updated only the feed; the displayed counters came from `chiTietPhien()` polling.

The browser/WebSocket/database flow was not exercised against a live isolated backend in this task. The trace above is source-level evidence; it is not a claim of live delivery.

## Changes made

- `fe/src/services/violationCounterSync.js` adds a small, pure synchronization helper. It accepts only official warning payloads with a valid session/student identity and all three non-negative cumulative counters; mutates only the matching student; de-duplicates bounded event IDs; and applies lock state only when the server snapshot says `biKhoa: true`. It does not infer/increment policy counters.
- `fe/src/components/GiangVien/GiamSatThi/index.vue:276,296,464-545,571-584` applies validated broadcast snapshots to existing reactive student objects. Polls capture a counter revision, merge over a pre-event snapshot if an event arrived during the request, and ignore responses from older overlapping requests or a prior session. Existing API results remain authoritative when no event raced the request.
- `fe/tests/violation-counter-sync.test.js` covers the 20 requested scenarios at helper/unit level.

The camera components, `teacherReceiver.js`, backend, event schema, polling interval, thresholds, exam modes, AI, and WebRTC behavior were not changed for this fix. The previously existing Phase 1 working-tree changes were preserved. A SHA-256 backup was made before editing the lecturer page at `C:\Users\Nam\AppData\Local\Temp\SmartClassroomViolationCounter_20261203\GiamSatThi-index.vue`; its hash matched the pre-edit working copy (`EA2C198FD12E54CD01335196272B6D713D7FFEE1B53EE4D4D2F5C8D1A0FD4F79`).

## Regression test results

The command `node --test tests/violation-counter-sync.test.js` completed with **20 passed, 0 failed**. These are deterministic unit tests of the synchronization helper, not 20 live browser integration tests. TC07–TC09 and TC19 establish accepting supplied API snapshots in helper tests; they do not independently prove backend persistence, reload, or reconnect in a running app.

| Case | Unit-level scenario | Result |
|---|---|---|
| TC01 | Initial API snapshot has zero counters | PASS |
| TC02 | Confirmed tab warning snapshot | PASS |
| TC03 | Confirmed camera warning snapshot | PASS |
| TC04 | Confirmed phone warning snapshot | PASS |
| TC05 | Consecutive cumulative snapshots | PASS |
| TC06 | In-flight poll cannot erase an event update | PASS |
| TC07 | Lecturer reload receives API snapshot | PASS* |
| TC08 | Student reload receives supplied API snapshot | PASS* |
| TC09 | Post-reconnect refresh accepts supplied API snapshot | PASS* |
| TC10 | Existing student object/counters survive paging reference | PASS* |
| TC11 | Two students remain isolated by student ID | PASS |
| TC12 | Duplicate event ID is ignored | PASS |
| TC13 | `connecting_slow` does not gate update | PASS |
| TC14 | Disconnected camera does not gate update | PASS |
| TC15 | Helper leaves peer connection reference untouched | PASS* |
| TC16 | Server lock snapshot is reflected without recalculating thresholds | PASS |
| TC17 | Helper operates without any camera state | PASS* |
| TC18 | Tab warning snapshot works when camera is not required | PASS |
| TC19 | Supplied post-submission API count is retained | PASS* |
| TC20 | Temporary protection alert without official counters is ignored | PASS |

`*` Unit-level approximation only. Camera paging/mounting, PeerConnection continuity, actual student/lecturer reload, and Reverb reconnect require browser/integration verification and remain BLOCKED.

The frontend production build was attempted twice. Default Vite config loading failed with `EPERM` writing `fe/node_modules/.vite-temp/...`; using Vite's `--configLoader runner` transformed 188 modules but then failed with `EPERM` creating the requested build output directory. No cache was cleared and no permission was changed. Thus production build is **BLOCKED**, not PASS. No backend test or live API/DB test ran; an isolated backend/session was not available. A browser E2E harness and test session were also unavailable.

`git diff --check` completed without whitespace errors. No full frontend suite result is claimed here; a previous run on this environment had unrelated Node `registerHooks` and Vite cache `EPERM` failures.

## Performance and regression limits

No live CPU, RAM, render, camera FPS, PeerConnection, request-count, WebSocket latency, or before/after measurements were collected. The fix adds no polling, request, or listener. It consumes the existing broadcast and mutates only the matching student's existing reactive object; the normal detail poll remains at its existing cadence. This source-level design avoids recreating camera tiles for each event, but camera continuity and video smoothness remain unverified without browser testing.

Risk remaining: delivery before the first student list is populated cannot be applied to a student object; the existing periodic API refresh should then recover the persisted DB snapshot. This recovery behavior is source-level expectation, not live-tested evidence.

## Safety / scope

- No database connection, database write, migration, seed, rollback, or restore was performed for this fix.
- No backend, `.env`, migration, dependency, or production configuration was edited.
- No Git commit, push, pull, reset, merge, deployment, or production restart was performed.
- No test servers or processes were started.
- The existing source changes from earlier Phase 1 work remain in the working tree; they were not reverted or overwritten.
