# Smart Classroom Monitor — Architecture, Performance & Stability Audit

**Audit date:** 2026-12-03 (Asia/Saigon)  
**Scope:** read-only source/config/history review. No source, environment, migration, or production data was modified by this audit. No tests or load runs were started.  
**Confidence labels:** **CONFIRMED** = directly visible in current source/config/history; **INFERRED** = likely effect from confirmed design; **NOT MEASURED** = requires runtime/device/network evidence; **BLOCKED** = required environment/tool unavailable.

## Executive findings

- **CONFIRMED:** Camera video uses direct WebRTC P2P. Laravel/Reverb carries signaling; it does not relay video. No SFU/MCU process or media-relay integration was found in the reviewed source/config.
- **CONFIRMED:** The lecturer monitoring UI mounts up to 9 camera tiles per page. The lecturer therefore has at most 9 active receiving peer connections per tab at a time, while session/alert updates still cover a larger set of students.
- **NOT MEASURED:** There is no defensible capacity claim for 10, 20, 40, 60, or 100 simultaneous cameras. No browser/device/network run, `getStats()` capture, k6 benchmark, or production load test was performed in this audit.
- **BLOCKED:** The existing local performance harness has no available k6 binary. Its configured stages are 1/5/10/20/30/50/75/100, which do not match the requested 1/5/10/20/40/60/100. I did not edit the harness or run nonmatching stages. The existing README/report documents a prior SQLite API smoke flow, not a media/WebRTC benchmark.
- **NOT VERIFIED:** The deployed Vercel/Render build SHA, runtime environment variables, TURN availability, and production behavior could not be inspected. A browser-tool request to the deployment endpoints was inaccessible. Local settings must not be treated as production settings.
- **CONFIRMED, conditional risk:** The Docker entrypoint runs `artisan migrate --force` before `config:clear`. A stale config cache in the image/runtime could make that migration use cached connection settings. Whether the deployed image contains such a cache is unknown.
- **CONFIRMED:** AI face and phone inference runs in the student browser using MediaPipe CPU delegation. This shares browser CPU/main-thread resources with UI and video encoding. Model/WASM delivery depends on external CDNs; initialization failure reaches a path that stops the camera.
- **CONFIRMED:** `StudentCamera.vue` changes a still-connecting UI state to disconnected after 10 seconds and clears its displayed stream without closing the peer connection. Slow ICE negotiation can therefore produce a false disconnected indication.
- **CONFIRMED:** Monitoring detail batches membership/profile/attempt/submission/violation queries, but retrieves all camera-warning rows for the exam and groups them in PHP on each refresh. The UI refreshes session detail every 15 seconds. This creates a history-growth risk; actual query duration/memory impact is NOT MEASURED. Lock thresholds may bound some warning types, but are not a general query limit.
- **CONFIRMED, scope limitation:** The student sender is a singleton with one `RTCPeerConnection`; signaling messages do not identify a specific lecturer receiver. Multiple lecturers observing the same student/session may compete for that one peer connection. The multi-lecturer scenario was not reproduced.

## System architecture

```mermaid
flowchart LR
  Student[Student browser<br/>Vue + exam + camera/AI] -->|REST / Sanctum| API[Laravel API]
  Teacher[Lecturer browser<br/>Vue monitoring] -->|REST / Sanctum| API
  API --> DB[(Configured database<br/>runtime target unverified)]
  Student <-->|WebSocket signaling<br/>Laravel Echo / Reverb| Reverb[Reverb]
  Teacher <-->|WebSocket signaling<br/>Laravel Echo / Reverb| Reverb
  Student <-->|WebRTC P2P video<br/>ICE: STUN, optional TURN| Teacher
  Student -->|AI inference on-device| AI[MediaPipe WASM/models<br/>external CDN dependencies]
  Student -->|draft / submit / alerts / evidence| API
  API -->|exam state / monitoring / evidence metadata| DB
  API -. optional uploaded evidence .-> Storage[Configured filesystem<br/>runtime target unverified]
```

### Exam participation and answer persistence

```mermaid
sequenceDiagram
  participant S as Student Vue
  participant API as Laravel API
  participant DB as Database
  S->>API: authenticate / load assigned exam
  API->>DB: resolve membership, exam, attempt and questions
  S->>S: start timer; camera and protection checks
  S->>API: start/resume attempt
  loop answer changes
    S->>S: debounce 700 ms; queue local backup
    S->>API: flush draft when eligible
    API->>DB: persist draft answers
  end
  S->>API: submit answer snapshot
  API->>DB: persist submission and score
```

Source shows a 1-second countdown tick, answer watcher with 700 ms debounce, and gated draft saving; draft autosave is skipped until required monitoring/camera readiness is met. The submit path waits for an in-flight draft, snapshots current answers, then posts submission. Local backup queue behavior is implemented in the frontend services; this audit did not run browser/network interruption scenarios.

### WebSocket signaling and camera path

```mermaid
sequenceDiagram
  participant S as Student browser
  participant R as Reverb
  participant T as Lecturer browser
  participant API as Laravel signal API
  S->>R: private student channel subscription
  T->>API: authorize private session/student channel
  T->>R: subscribe to student signaling channel
  S->>API: camera_ready (REST)
  API->>R: broadcast signal synchronously
  T->>API: request_offer (REST)
  API->>R: relay request_offer
  S->>S: create offer / set local description
  S->>API: offer + each ICE candidate (REST)
  API->>R: broadcast each signaling event
  T->>T: answer and set remote description
  T->>API: answer + ICE candidates (REST)
  API->>R: broadcast to student
  S-->>T: direct P2P video after ICE connectivity
```

`WebRtcSignalController` uses authenticated, throttled REST signaling and validates role/type/payload. Events implement `ShouldBroadcastNow`, so signaling broadcast itself is synchronous and does not depend on a queue worker. Each ICE candidate is a separate API request and synchronous broadcast. Reverb is a control/signaling path; it is not the media path.

### AI and alerts

```mermaid
flowchart LR
  Cam[getUserMedia video] --> Shared[Shared camera MediaStream]
  Shared --> Peer[WebRTC sender]
  Shared --> Face[Face detector<br/>CPU, ~500 ms cadence]
  Shared --> Phone[Object detector<br/>CPU, adaptive ~200 ms target]
  Face --> Alert[Confirmation / violation event]
  Phone --> Alert
  Alert -->|REST evidence/event| API[Laravel API]
  API --> DB[(Database)]
  API -->|ShouldBroadcastNow| Reverb[Reverb]
  Reverb --> Teacher[Lecturer UI]
```

Model/WASM loading occurs in the client; the camera stream is emitted for WebRTC before inference initialization completes. The initialization error handler can stop the camera. Detection calls use CPU delegate and run on the browser execution path. This is a source-level contention risk, not a measured CPU attribution. No GPU delegate, Web Worker inference, student-device matrix, or real camera performance sample was available.

## WebRTC design and selective connection

| Area | Source-backed finding | Evidence boundary |
|---|---|---|
| Topology | Direct one-to-one student-to-lecturer P2P; no SFU/MCU media relay found | CONFIRMED from sender/receiver and deployment source; production topology NOT VERIFIED |
| Student peer connections | One singleton `peerConnection` in `studentSender.js` | CONFIRMED for one browser tab/instance |
| Lecturer peer connections | Receiver connections keyed by student profile; monitoring page mounts 9 tiles | CONFIRMED; maximum 9 receiving PCs for visible tile components per tab |
| Signaling | REST API + private Reverb channels; candidate messages individually posted | CONFIRMED |
| STUN/TURN | Defaults include public Google STUN; TURN is returned only if URL(s) and shared secret exist in runtime config; generated credentials are time-limited | CONFIRMED code; actual production TURN setting NOT VERIFIED |
| Video resolution | Camera requests ideal 640×480; sender adds local video tracks | CONFIRMED request constraint; negotiated output resolution NOT MEASURED |
| FPS/bitrate/codec | No explicit fixed sender bitrate, codec, or frame-rate constraint found in reviewed sender path | NOT MEASURED; browser negotiation is environment-dependent |
| Recovery | Sender and receiver have retry/recovery paths; channel reconnect and candidate buffering are implemented | CONFIRMED code; real network loss/reconnect behavior NOT REPRODUCED |
| Multi-lecturer | One student singleton and no receiver/lecturer identity in signaling payload | CONFIRMED limitation/risk; actual race outcome NOT REPRODUCED |
| UI timeout | 10-second connecting timer clears the rendered stream and marks disconnected, but does not close PC | CONFIRMED code; user-visible false-negative rate NOT MEASURED |

For **N** visible student cameras, the lecturer downloads and decodes up to **N** independent incoming video streams. Each student uploads one stream to each active lecturer peer connection, so adding lecturers can multiply student upload and student peer-connection work. At the current UI page size, one lecturer tab activates at most 9 receiving streams; navigating pages unmounts old tiles and mounts the new page. The list and alert subscriptions still include more students, so nine is not a cap on all API polling, channel authorization, or alert state.

No `RTCPeerConnection.getStats()` evidence was collected. `bytesSent/Received`, frames encoded/decoded/dropped, FPS, packet loss, jitter, RTT, freeze duration, selected candidate type, available bitrate, and CPU/GPU utilization are all **NOT MEASURED**. Network differences (Wi-Fi, cellular/CGNAT, campus firewall, cross-network) and browser/device differences must be measured before attributing camera failures to TURN, network quality, or server capacity.

## Backend, data, API, queue and deployment

- Laravel routes use Sanctum for authenticated workflows; WebRTC signaling has a named rate limiter. Reverb channel authorization checks session/student/teacher relationship in `routes/channels.php`.
- `chiTietPhien` loads class members, profiles, attempts, submissions and grouped tab violations in batches. It reads camera warnings without a row limit before grouping/counting and is polled every 15 seconds by the lecturer page. This is a concrete data-volume risk to profile as warning history grows. Indexes exist for several evidence and violation access patterns; actual query plans depend on the unavailable runtime database.
- `routes/console.php` registers a daily evidence purge command. `supervisord.conf` starts PHP-FPM, Reverb and nginx, but no queue worker or scheduler process. The scheduler command must therefore be invoked externally for scheduled cleanup. Synchronous broadcast events do not require a worker; any future/other queued jobs require an external queue worker.
- `.env.example` defaults to PostgreSQL and database-backed session/cache/queue; runtime platform variables are not available. Reverb server binds port 8080; nginx proxies WebSocket paths. Vercel rewrites `/api/*` to the Render backend and uses SPA fallback.
- `be/docker/start.sh` performs migration before `config:clear`. **Conditional deployment risk:** if a stale config cache enters the image/runtime, migration could use cached settings. The repository has no `.dockerignore` found in the reviewed roots and Dockerfile copies the build context; local build-context contamination is possible. The actual remote build context and Render variables/image are unknown, so this is not a claim that production used the root `.env` or stale cache.
- README files describing the frontend as a placeholder are stale versus the actual Vue app. Treat the source and active deployment configuration (currently unavailable) as the architecture evidence, not those summaries.

## Recent Git history and working tree

Current HEAD is `8a26820` (`perf(webrtc): connect webcam P2P only for active exam students`). Recent history includes `3997cde` WebRTC initialization/retry/listener changes, `18755d3` AI/Reverb/signaling changes, `69b9672` slow-STUN recovery, `262801b` restore of the pre-Phase-1 direct sender/receiver implementation, and `8a26820` selective webcam mounting. The reflog records a fast-forward pull from `7a35331` to `8a26820` at 2026-12-03 17:46:55 +07:00, after the earlier test run. This audit did not pull, checkout, or alter Git.

At audit time `git status` reports 28 modified tracked files. Their filesystem modification times coincide with the fast-forward checkout. `git diff --ignore-space-at-eol --stat` is empty: the reported changes are line-ending/whitespace-at-EOL differences, with no semantic diff under that comparison. The backend app/routes/config/migrations diff is clean. The root Laravel log is an ignored workspace artifact and was appended by the earlier failed migration attempt (see safety findings below). No file was reverted or normalized.

The history shows both fixes and a deliberate WebRTC restore followed by selective mounting; this means reports describing an earlier implementation should not be assumed to describe HEAD. `SMART_CLASSROOM_CLEAN_PERFORMANCE_REPORT.md` was not present. Existing performance reports include estimates that are not backed by captured real-media metrics in the reviewed artifacts; in particular, percentage claims about camera failure due to TURN are not validated measurements here.

## Performance scenarios and evidence status

| Requested scenario | Current source-only assessment | Runtime result |
|---|---|---|
| 1 lecturer / 1 student | One P2P sender and one receiving PC; low topology count | NOT MEASURED |
| 1 / 5 | Up to 5 active lecturer receiving PCs | NOT MEASURED |
| 1 / 10 | UI displays 9 at once; one camera is outside the visible page | NOT MEASURED |
| 1 / 20 | Same 9-at-a-time video UI; broader session/alert subscriptions and polling remain | NOT MEASURED |
| 1 / 40 | Same visible-PC cap; no sustained API/media load evidence | NOT MEASURED |
| 1 / 60 | Same visible-PC cap; no sustained API/media load evidence | NOT MEASURED |
| 1 / 100 | Same visible-PC cap; no sustained API/media load evidence | NOT MEASURED |
| Multiple lecturers / classes | More peer links and independent polling; shared student sender creates multi-lecturer risk | NOT MEASURED |

The harness scripts are designed for API exam-flow traffic against disposable SQLite clones, not camera, MediaPipe, WebRTC, or Reverb load. The checked-in stage list differs from the requested scenarios, and k6 is unavailable, so no stage was run. The environment also did not provide a controlled fleet of browsers, webcams, devices, or isolated cross-network endpoints. **No claim that the system supports 100 simultaneous students is justified by this audit.**

## Post-test safety findings (strict read-only review)

- The first recorded `artisan migrate` error is timestamped 2026-12-02 11:53:38 UTC (18:53:38 Asia/Saigon). Laravel’s stack trace points to the isolated scratch backend. The cached root config contained MySQL `127.0.0.1:3306`, database `smart_classroom_monitor`; at that time the scratch `.env` was later changed to SQLite (mtime 18:55:11). The failed statement was a SELECT against `information_schema.tables` to check for `migrations`.
- The socket error occurred before a MySQL handshake. The next recorded database access at 11:53:44 UTC also failed at socket access. These errors are evidence that the recorded attempt did not establish a DB connection or execute DDL/DML. The copied Laravel config had an absolute logging path into the original root `be/storage/logs/laravel.log`; that root log mtime is 18:53:44 Asia/Saigon. This is a confirmed non-code workspace side effect of the failed attempt.
- A current PDO connection attempt with a read-only session failed because `127.0.0.1:3306` actively refused the connection. No database SELECT/SHOW query could be completed. No SQL backup/baseline was found in the repo search.
- **KHÔNG THỂ XÁC MINH:** current original MySQL table inventory, schema/FKs, migration history, business-table contents, test-fixture presence, or equality to a pre-test baseline. The connection is unreachable and no baseline/backup exists. The failed first attempt strongly indicates that command did not modify MySQL, but it does not prove the whole live database is unchanged.
- EQ-10: raw `sprint3-results.json` says FAIL because an alert contained a stale MCQ message. The screenshot shows essay mode with the required model-answer field empty, browser native required-field validation, and question count unchanged. This supports that no save occurred and required validation blocked submission; the stale alert assertion is not a valid failure signal. EQ-10 is best classified PASS from the available screenshot + state assertion evidence, but the old detail JSON/report remain contradictory and were not edited. Aggregate 55 PASS / 0 FAIL / 5 BLOCKED agrees only if that correction is accepted; raw evidence must remain disclosed.
- EP-05: the JSON records POST start HTTP 422 and a separate attempt-state GET HTTP 200. The browser script labels that GET status `attempt HTTP`, after clicking the PC option. No selection-response status or HAR is recorded; the screenshot proves only that the UI displayed the eligibility warning. The reported selection HTTP 200 versus expected 403 is unsupported; exact selection status is unverified and EP-05 remains BLOCKED.

## Integrity and limitations

- No source, migration, dependency, environment, database, cache, or Git change was made during this audit. No test or load process was started. Known test ports 18100–18102 and 8001 had no listeners at inspection.
- Current source diff for backend app/routes/config/migrations is clean. Working-tree line-ending differences are reported above; do not normalize them as part of this audit.
- The original root `.env`, cached Laravel config, and database were not edited by this audit. The historical failed migration did append to the root ignored Laravel log as described above.
- Live Vercel/Render configuration, Git deployment SHA, Render/Neon database state, TURN credentials, logs/metrics, and actual student/lecturer device/network behavior were unavailable. These remain NOT VERIFIED, not inferred from local defaults.

## Recommended evidence collection before a capacity decision

1. Establish a reachable, independently authenticated read-only path plus a pre-test baseline/backup hash for the real database; compare inventory/schema/migration ledger and fixture markers without modifying it.
2. Confirm the deployed commit SHA and environment settings from Vercel/Render control planes; verify TURN and external scheduler/queue setup without exposing credentials.
3. Run the requested API load stages on an isolated disposable environment with exact 1/5/10/20/40/60/100 workloads and capture p50/p95/p99, errors, throughput, CPU/RAM, DB connections/slow queries, and data-integrity checks.
4. Separately run controlled real-browser camera scenarios across device and network classes. Capture `getStats()` at sender and receiver, browser CPU/memory, candidate type, encode/decode/FPS/drop/jitter/RTT/freezes, and Reverb/API traces. Include student-before-teacher, student-after-teacher, simultaneous join, permission delay, reconnect, page changes, submission, and multiple lecturer cases.

These are evidence requirements for a later authorized performance/capacity decision; no remediation was applied in this audit.
