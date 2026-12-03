# Smart Classroom Monitor — Phase 1.5 Camera Verification

**Ngày:** 2026-12-03 (Asia/Saigon)  
**Baseline:** HEAD `8a26820a09fce57ea01a2e18649f602b7e0ea82b`; Phase 1 working changes preserved.  
**Kết luận checkpoint:** **FAIL / BLOCKED**. Production build passed, but full frontend tests had two failures and no browser automation/runtime was available to run the required camera checks. Do not claim real-world camera stability; Phase 2 audit is stopped at the requested gate.

## Executive results

| Check | Result | Evidence |
|---|---|---|
| Node runtime inventory | BLOCKED | Only `C:\Program Files\nodejs\node.exe`, v22.14.0, found in PATH and checked common install locations. No `.nvmrc`, `.node-version`, project `engines`, or version pin in `fe/package.json`/lockfile. |
| Frontend unit suite | FAIL | `npm run test:unit`: 19 passing, 2 failing. Selective-webcam test cannot import `registerHooks`; Vite proxy test got Windows `EPERM` unlinking an existing Vite dependency-map cache file. |
| New Phase 1 regression test | PASS | `node --test tests/connection-timeout.test.js`: 2/2. |
| Production build | PASS | Vite 6.4.3 transformed 187 modules and built 70 files into a new Temp output directory. Existing `fe/dist` was not overwritten. |
| Declared frontend dependency inventory | INCOMPLETE | `npm ls --depth=0` reports `bootstrap` and `bootstrap-icons` as unmet. No packages were installed; the build succeeded with the currently present dependency tree. |
| Vue templates | PASS | Earlier focused compiler check passed for `StudentCamera.vue` and monitoring page; full production build also compiles the app. |
| Selective webcam runtime regression | BLOCKED | Test harness failed at import before assertions ran; no Browser E2E tool/package or isolated backend/Reverb/session available. |
| Real webcam / cross-network | BLOCKED | No test session, webcam run, or two independent networks. |
| WebRTC `getStats()` | NOT MEASURED | No active peer pair to inspect; application source contains no `getStats()`, `requestVideoFrameCallback`, or decoded-frame diagnostics. |

Node’s synchronous `module.registerHooks()` first became available in Node v22.15.0 (and v23.5.0); the installed v22.14.0 is below that requirement. [Node.js v22.15.0 module API](https://nodejs.org/download/release/v22.15.0/docs/api/module.html). The project itself declares no Node engine, so this is a test-harness runtime requirement rather than a stated application engine.

## Baseline and protection

- Phase 1 files were preserved. No Phase 1 source changes were reverted or edited in this verification pass.
- Starting working tree for this pass contained the Phase 1 source diff, the Phase 1 report, architecture report, and Phase 1 helper/test; no unrelated tracked change was present.
- Existing `fe/dist` contained build output timestamped 2026-11-17. Its `index.html` timestamp remained unchanged. The successful build output is isolated at `C:\Users\Nam\AppData\Local\Temp\SmartClassroomPhase15Build_20261203`.
- The test failure reported `EPERM` while trying to unlink `fe/node_modules/.vite/deps/@mediapipe_tasks-vision.js.map`; the file remained present. No cache was manually deleted or cleared.
- No API/database write, server startup, migration, seed, or production access occurred.

## Frontend test/build details

`npm run test:unit` result:

- **19 passed**.
- **2 failed**:
  1. `tests/selective-webcam.test.js` could not load because `node:module` has no named export `registerHooks` in Node v22.14.0. The assertions did not run.
  2. `tests/vite-proxy.test.js` failed with `EPERM` unlinking the existing optimized dependency map in `node_modules/.vite`. This is an environment/filesystem failure; it does not establish a product regression.

The focused timeout unit test passed both nonterminal-peer and terminal-peer cases. Production build command used Vite directly with an external `outDir` so the existing ignored `fe/dist` artifacts were preserved; it completed successfully with 187 modules transformed. The first attempted npm forwarding syntax passed the output path as a positional Vite argument and failed before transforming modules; the direct Vite invocation then succeeded.

### Runtime compatibility guidance

Use an already-installed Node runtime v22.15.0 or newer from an isolated shell for the existing selective-webcam test; do not upgrade the system Node globally. If none is available, keep that suite BLOCKED until an approved runtime is supplied. To resolve the separate cache permission failure safely, run the proxy test in an isolated checkout/cache directory or investigate the locked/read-only cache owner; do not delete or clear the existing Vite cache as a workaround.

## Camera lifecycle source review

### Lecturer tile states

| State/event | Current source behavior | Verification status |
|---|---|---|
| `not_started` / `waiting` | No camera PC unless eligible and auto-connect becomes true; existing selective watch/eligibility logic unchanged. | Source reviewed; selective tests BLOCKED. |
| `connecting` | Timer counts down for 10 seconds while waiting for WebRTC/video readiness. | Source reviewed. |
| `connecting_slow` | Added in Phase 1. Timeout retains the stream and peer; tile stays in the connecting filter/count, not offline. | Unit helper PASS; no browser runtime. |
| `connected` | Requires receiver `connectionState === connected` plus a live, unmuted remote video track in the tile logic. | Source reviewed; does not prove decoded frames or actual playback. |
| `disconnected` / `failed` | Driven by receiver state/recovery callbacks; track `ended` maps the tile to disconnected. | Source reviewed; retry/reconnect not exercised. |
| `camera_stopped` | Signal closes the receiver PC and clears the displayed stream. | Source reviewed; no live signal test. |
| submitted / locked / no camera | Existing props/eligibility suppress the camera tile or show terminal/business state. | Source reviewed; no E2E across exam modes. |

Code evidence: timeout and state mapping are at `fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue:250-314`; track attachment and playback are at `:273-287,333-343`; tile cleanup is at `:474-480`. The page count and filter are at `fe/src/components/GiangVien/GiamSatThi/index.vue:312-319,365-368`.

### Media is not the same as peer connectivity

- `fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue:273-287,333-343` receives `ontrack`, attaches `srcObject`, and calls `video.play()`. A rejected `play()` is logged, while connection status is otherwise inferred from peer state and track readiness. It does not verify frame decode progression.
- If the PC becomes `connected` but no track/frame arrives, `updateVideoStatus()` remains in connecting; after 10 seconds it can remain `connecting_slow` indefinitely because a connected PC may not emit another state change. This is **source-confirmed possible behavior, NOT REPRODUCED**.
- If `ontrack` arrives but the video element cannot play, the connection/track checks can still report connected without proof that frames are visible. This is **source-confirmed diagnostic gap, NOT REPRODUCED**.
- Remote track `mute`, `unmute`, and `ended` events are observed. A muted track can return to a connecting state; an ended track reports disconnected. Frozen video with a live, unmuted track is not detected.
- Phase 1’s timeout fix itself passed its helper tests and compiled. The browser questions “connects after 10s,” “media after `ontrack`,” “frozen while connected,” “failed while slow,” “retry after unmount,” and “camera 1 unaffected when camera 2 joins” remain **NOT VERIFIED** without browser execution.

### Selective Webcam Connection checklist

The existing test source covers 40 alert subscriptions with only 9 visible camera watchers, zero pre-ready peer/request_offer, one-student-only start, preserving the first peer when a second student becomes ready, cleanup on submission, auto-connect for ready state, and listener cleanup on page changes. The test suite failed before these assertions executed.

Not executed: lecturer-before-student, student-before-lecturer, F5 on either side, Reverb reconnect, delayed/early `camera_ready`, expired cache, camera beyond the visible page, AI warning independence, full modes `ONLINE_CAMERA_REQUIRED` / `LAB_NO_CAMERA` / `HYBRID_PC_LAPTOP`, or actual PC/ICE counts. No whole-class camera loading was restored; page size remains 9.

## Phase 2 gate

The required condition for proceeding with a read-only AI audit was that automated/browser checks be available and pass, with only physical cross-network testing unavailable. That condition is not met: the frontend suite has failures and no browser automation package/session exists. **Phase 2 implementation and deeper profiling are stopped.** A separate AI report records only preliminary source observations made while checking the gate and marks the full audit incomplete.

## Safety confirmation

No commit, push, pull, merge, reset, deploy, database/schema/config change, migration, seed, dependency install, or production load test occurred. No source was changed during this Phase 1.5 pass.
