# Smart Classroom Monitor — Phase 2 AI Performance Audit

**Ngày:** 2026-12-03 (Asia/Saigon)  
**Status:** **BLOCKED / INCOMPLETE — preliminary read-only observations only**. The Phase 1.5 checkpoint failed: the complete frontend test command had two failures, and no browser automation environment was available. Per the request, full Phase 2 audit/profiling did not proceed and no AI change was made.

## Gate evidence

- `npm run test:unit`: 19 passed, 2 failed. Selective-webcam harness could not import Node’s `registerHooks`; Vite proxy test hit Windows `EPERM` unlinking an existing optimized dependency map.
- Production build passed separately, but build success does not replace the failed test gate or browser verification.
- No Playwright, Selenium, or Puppeteer dependency is installed; no test backend/session or browser peer fixture was available. Chrome is installed, but a browser binary without an E2E harness and safe test session is not a camera test.
- No camera, AI, WebRTC, device, heap, CPU, long-task, or memory-growth measurements were collected.

## Preliminary source observations only

These findings are not a completed Phase 2 audit and have not been reproduced in a browser.

| Observation | Source evidence | Confidence / impact |
|---|---|---|
| Both detectors request CPU delegation | `fe/src/components/SinhVien/LamBaiKiemTra/GiamSatCamera.vue:490-516` creates FaceDetector and ObjectDetector with `delegate: 'CPU'`; synchronous inference calls are at `:313` and `:369`. | CONFIRMED source; CPU share and user-visible lag NOT MEASURED. |
| AI and WebRTC share the same camera stream | `GiamSatCamera.vue:451-482` obtains/announces one `getUserMedia()` stream; `fe/src/components/SinhVien/LamBaiKiemTra/index.vue:433-443` passes it to `studentSender`; AI uses the same video element. | CONFIRMED source; no evidence of a second capture in this component path. |
| Face and phone inference do not overlap in JavaScript | `GiamSatCamera.vue:130,299-314,337-425` uses shared `busy`; phone detection reschedules when busy and face interval ticks return early. | CONFIRMED source; resulting cadence/FPS impact NOT MEASURED. |
| Cadences are 500 ms face checks and adaptive phone scheduling around a 200 ms target | `GiamSatCamera.vue:103-110,549-558` uses `setInterval(checkCamera, 500)` plus timer-driven phone inference with adaptive delay. | CONFIRMED source; actual cadence on devices NOT MEASURED. |
| Model/WASM initialization failure stops the entire camera stream | `GiamSatCamera.vue:485-520,557-571` loads runtime/models after `stream-ready`; startup catch calls `stopCamera(true)`. Cleanup at `:625-675` emits stopped, stops tracks, and closes detectors. | CONFIRMED source; whether a narrower safe failure state is permitted requires policy review. No change made. |
| Runtime phone inference failure is handled differently | `GiamSatCamera.vue:337-425` sets `phoneDetectionFailed` and an error message, then stops phone inference; it does not emit `camera-state(false)` or stop the stream. `index.vue:585-603` can leave `cameraReady` true. | CONFIRMED source path; policy consequence needs product/security decision. Not reproduced; no change made. |
| Stale model-load rejection can race with a later start | `GiamSatCamera.vue:431-571` checks captured generation after successful awaits, but catch at `:557-571` calls `stopCamera(true)` without checking that generation. A prior startup rejection after a newer start may stop the newer stream. | Source-supported race hypothesis; NOT REPRODUCED. No fix made because checkpoint blocks Phase 2 changes. |
| Model instances are closed on stop/unmount | `GiamSatCamera.vue:625-690` clears timers, stops stream tracks, clears video, closes detector instances, resets state, and invokes cleanup on unmount. | CONFIRMED source; memory leak over repeated 5/15/30-minute runs NOT MEASURED. |
| External model/WASM delivery is required | URLs and initialization are at `GiamSatCamera.vue:76-78,485-516`. WASM comes from jsDelivr and models from Google Storage. Browser caching and network latency are environment-dependent. | CONFIRMED URLs; fetch count/cache behavior and initialization duration NOT MEASURED. |

## Performance measurements

| Metric | Result |
|---|---|
| CPU / GPU utilization | NOT MEASURED |
| RAM / JS heap / WASM memory over 5, 15, 30 minutes | NOT MEASURED |
| Face / phone inference duration and actual cadence | NOT MEASURED |
| Browser long tasks / main-thread blocking | NOT MEASURED |
| Video FPS, encoded/decoded/dropped frames | NOT MEASURED |
| WebRTC encoding time / camera first-frame time | NOT MEASURED |
| AI model initialization and CDN latency | NOT MEASURED |
| Repeated initialization / leak behavior | NOT MEASURED |

No Task Manager estimate or source-level cadence has been represented as device performance data.

## Options to consider after the Phase 1.5 gate passes

No option is approved or implemented.

| Option | Potential benefit | Compatibility / risk | Rollback |
|---|---|---|---|
| A. Keep CPU and improve lifecycle/error isolation | Lowest architectural risk; could prevent stale initialization from affecting a newer capture while preserving current inference. | Must define fail-closed exam behavior for either detector failing; runtime phone failure currently appears different from startup failure. | Revert the isolated lifecycle change and its tests. |
| B. GPU delegate | Could reduce CPU contention on supported devices. | Browser/GPU/backend support varies; device loss and low-end GPU compatibility need a tested fallback. Accuracy/cadence must be compared. | Retain CPU as tested fallback; do not switch default without device matrix. |
| C. Web Worker inference | Could reduce main-thread blocking if MediaPipe task and video-frame transfer support the chosen browser path. | Transfer/copy cost, OffscreenCanvas/VideoFrame support, lifecycle complexity, and compatibility risk. | Keep existing main-thread worker-free path behind an isolated implementation boundary. |
| D. WASM/model delivery caching | May reduce repeated download/start latency. | Browser/CDN cache headers and offline behavior must be measured; cannot treat cached assets as guaranteed. | Existing public asset URLs remain fallback. |
| E. Remove duplicate frame processing | Shared `busy` and frame-time guards already prevent simultaneous/repeated work; measure before changing cadence. | Reducing checks risks delayed detection or policy drift. Thresholds/cadence must remain unchanged absent approval. | Restore prior loop scheduling. |

No option should change model, threshold, confirmation rules, mandatory monitoring policy, or default CPU behavior without approval and comparison evidence.

## Required next steps before resuming

1. Run the unchanged frontend suite under an already-approved Node v22.15.0+ runtime; no system-wide Node upgrade. `registerHooks()` is documented as added in v22.15.0: [Node.js v22.15.0 module API](https://nodejs.org/download/release/v22.15.0/docs/api/module.html).
2. Resolve the Vite proxy test cache permission failure using an isolated writable cache/checkout, not by deleting the current `.vite` cache.
3. Obtain an approved browser E2E harness and an isolated test backend/Reverb session; pass selective webcam regression before continuing.
4. After the gate passes, profile the student flows with and without AI, then AI+WebRTC and full exam, with actual device/browser CPU, heap, inference, long-task, FPS, and `getStats()` measurements at 5/15/30 minutes.
5. Only then complete Phase 2 root-cause analysis and request approval before changing AI lifecycle, delegation, worker strategy, or exam gating.

## Safety

This report contains source-only preliminary findings. No AI algorithm, lifecycle, model, threshold, camera policy, database, `.env`, dependency, or production configuration was changed. No commit, deployment, production restart, migration, or load test occurred.
