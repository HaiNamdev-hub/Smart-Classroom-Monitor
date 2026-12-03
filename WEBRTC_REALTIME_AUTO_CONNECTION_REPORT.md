# BÁO CÁO SỬA LỖI KẾT NỐI WEBCAM REALTIME TỰ ĐỘNG (PHASE 2)

**Dự án:** Smart Classroom Monitor  
**Thư mục làm việc:** `D:\Capstone 1\Smart-Classroom-Monitor`  
**Phạm vi:** Tự động kết nối WebRTC webcam Sinh viên → Giảng viên, giải phóng độ trễ khởi tạo AI, xử lý giới hạn Reverb / signaling burst / UI trạng thái, giữ nguyên toàn bộ nghiệp vụ thi và bảo mật.

---

## 1. Xác minh trạng thái Production & Nguyên nhân gốc

### 1.1. Trạng thái Production đã quan sát (chỉ đọc)
- **Frontend (Vercel `https://smart-classroom-monitor-sandy.vercel.app`):** đã chứa bundle Phase 1 (`assets/index-wrGBDgCd.js`, `assets/index-D0Nuf55j.js`, `assets/index-D4q4aWzx.js`, `assets/latencyMetrics-DjWXuw00.js`) trỏ tới `https://smart-classroom-monitor.onrender.com` và Reverb WSS `:443` key `wb5jfofeqpobmdzyoz0i`.
- **Backend (Render `https://smart-classroom-monitor.onrender.com`):** `/up` trả `200`, CORS preflight trả `204`, các endpoint chưa đăng nhập (`/api/webrtc/ice-config`, `/api/webrtc/signal`, `/api/broadcasting/auth`) trả `401`, Reverb WSS mở kết nối thành công (`pusher:connection_established`, `activity_timeout: 30`). Git SHA phía Render không lộ công khai qua header/HTML.
- **TURN Production:** chưa cấu hình TURN server (`ice-config` chỉ trả STUN trên production theo báo cáo audit trước đó).

### 1.2. Các nguyên nhân kỹ thuật đã chứng minh & xử lý trong source local

| # | Nguyên nhân gốc được xác minh | Ảnh hưởng thực tế | Biện pháp xử lý |
|---|---|---|---|
| **1** | `be/config/reverb.php` & `be/docker/start.sh` giữ mặc định `max_request_size = 10_000` và `max_message_size = 10_000` | `Laravel\Reverb\Servers\Reverb\Http\Request::from()` ném `OverflowException` khi JSON envelope hai lớp của SDP `offer`/`answer` vượt 10 KB (~12+ KB với nhiều ICE candidates / SDP attributes) | Nâng mặc định có chặn trần an toàn lên `131_072` bytes qua `REVERB_MAX_REQUEST_SIZE` và `REVERB_APP_MAX_MESSAGE_SIZE`; vẫn giữ validate `max:65536` trên `data.sdp` ở controller |
| **2** | Backend broadcast mặc định gọi vòng ra `REVERB_HOST` công khai qua HTTPS | Tăng độ trễ và nguy cơ nghẽn socket khi PHP-FPM và Reverb cùng chạy trong container | Thêm biến `REVERB_INTERNAL_HOST`, `REVERB_INTERNAL_PORT`, `REVERB_INTERNAL_SCHEME` trong `be/config/broadcasting.php` (fallback về `REVERB_HOST/PORT/SCHEME`) và export `127.0.0.1:8080` http trong `be/docker/start.sh`, giữ nguyên WSS public cho browser |
| **3** | `WebRtcSignalController.php` chưa hỗ trợ gom nhóm `candidates` và chưa bắt lỗi broadcast | Gửi từng ICE candidate riêng lẻ dễ chạm HTTP `429` khi nhiều SV vào cùng lúc; lỗi Reverb dễ rơi thành HTTP `500` lộ trace hoặc không có log metadata | Bổ sung loại tín hiệu `'candidates'` (mảng `1..24` candidate, giữ nguyên rule kiểm tra từng phần tử); bọc `broadcast(...)->toOthers()` trong `try/catch (\Throwable)` trả HTTP `503` và log metadata an toàn (`phien_id`, `sinh_vien_id`, `sender_role`, `signal_type`, `sdp_bytes`, `candidate_count`), không log SDP/token |
| **4** | FE gửi từng `candidate` đơn lẻ không có retry `429`/`503`; `TeacherReceiverCore::setupPeerConnection()` xóa `conn.pendingCandidates` ngay cả khi chưa từng có `pc` cũ | Candidate phát sinh trong lúc `await getRtcConfiguration()` bị mất; burst candidate gây `429` không tự phục hồi | Tạo `fe/src/services/webrtc/signalTransport.js` (`createCandidateBatcher` gom 60ms/tối đa 12 candidate, `postWebRtcSignal` retry `429`/`503` tôn trọng `Retry-After`/backoff); giữ `pendingCandidates` khi `!hadExistingPc`; prefetch ICE config ngay trong `init()` / `watchStudent()` |
| **5** | `LamBaiKiemTra/index.vue` chỉ cho phép `initWebRtcIfReady()` khi `officialExamActive` (`IN_PROGRESS \| CAMERA_BLOCKED`) và không ngắt `studentSender` ngay khi `submitExam()` | Đo E2E trước khi sửa cho thấy độ trễ `8,509.8 ms` giữa `camera_stream_ready` và `student_sender_init` vì phải chờ MediaPipe WASM/TFLite nạp xong; lúc nộp bài `window.alert` giữ stream mở cho tới khi bấm OK | Bổ sung `canStreamWebRtc()` cho phép khởi tạo WebRTC ngay khi `@stream-ready` phát trong giai đoạn `PRE_EXAM \| PREPARING \| IN_PROGRESS \| CAMERA_BLOCKED` (vẫn giữ nguyên `cameraReady` + AI + fullscreen bắt buộc trước `POST /bat-dau` và trước khi mở câu hỏi); gọi `studentSender.disconnect()` ngay khi `submitted = true` trước `window.alert` |
| **6** | `StudentCamera.vue`, `cameraUiState.js`, `teacherReceiverCore.js`, `GiamSatThi/index.vue` thiếu trạng thái phân biệt `Chưa tham gia thi` / `Camera sẵn sàng` | Sinh viên chưa bắt đầu thi vẫn bị retry 3–4 lần rồi hiện nhầm `Mất kết nối`; thiếu theo dõi chuyển đổi `attemptStarted` / `daNopBai` | Bổ sung `'not_started'` và `'camera_ready'` qua `resolveCameraUiStatus()`, chỉ hiển thị `Chưa tham gia thi` khi `!attemptStarted`, hỗ trợ đủ 8 nhãn trạng thái và watcher cho `student.attemptStarted` & `student.daNopBai` |

---

## 2. Danh sách file đã thay đổi / bổ sung trong dự án

### Backend (`be/`)
1. [reverb.php](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/config/reverb.php) — Dùng `REVERB_MAX_REQUEST_SIZE` và `REVERB_APP_MAX_MESSAGE_SIZE` mặc định `131_072`.
2. [broadcasting.php](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/config/broadcasting.php) — Thêm fallback `REVERB_INTERNAL_HOST`, `REVERB_INTERNAL_PORT`, `REVERB_INTERNAL_SCHEME` cho kết nối broadcast nội bộ.
3. [start.sh](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/docker/start.sh) — Export các biến `REVERB_INTERNAL_*` và `REVERB_*_SIZE` cho container Render.
4. [WebRtcSignalController.php](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/app/Http/Controllers/WebRtcSignalController.php) — Hỗ trợ `'candidates'` batch (`1..24`) cho cả teacher/student, bắt lỗi broadcast trả `503` + log không lộ SDP.
5. [WebRtcPhase2SignalingTest.php](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/tests/Feature/WebRtcPhase2SignalingTest.php) — Bổ sung 3 feature test kiểm chứng tràn buffer 10 KB vs 128 KB với Offer/Answer >12 KB, validation `'candidates'`, và lỗi `503` log an toàn.

### Frontend (`fe/`)
6. [signalTransport.js](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/services/webrtc/signalTransport.js) — `postWebRtcSignal` (retry `429`/`503`) và `createCandidateBatcher` (60ms / 12 items).
7. [studentSenderCore.js](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSenderCore.js) — Tích hợp batching ICE candidate, `'candidates'` handler, prefetch `getRtcConfiguration()`, flush khi `iceGatheringState === 'complete'`, retry `429`/`503`, giữ milestone latency đầu tiên với `{ overwrite: false }`.
8. [teacherReceiverCore.js](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiverCore.js) — Tích hợp batching ICE, `'candidates'` handler, bảo toàn early candidates khi chưa có `pc`, hỗ trợ `attemptStarted` / `updateStudentAttemptState()` / `'camera_ready'`, prefetch `getRtcConfiguration()`.
9. [cameraUiState.js](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/services/webrtc/cameraUiState.js) — Cập nhật `resolveCameraUiStatus` với `attemptStarted`, `'not_started'`, `'camera_ready'`.
10. [LamBaiKiemTra/index.vue](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue) — Khởi tạo WebRTC ngay trên `stream-ready` qua `canStreamWebRtc()`, không chặn bởi AI load; gọi `studentSender.disconnect()` ngay khi `submitted = true`.
11. [StudentCamera.vue](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue) — Hiển thị rõ toàn bộ 8 trạng thái (`Chưa tham gia thi`, `Chưa bật camera`, `Camera sẵn sàng`, `Đang kết nối`, `Đang truyền webcam`, `Đang phục hồi kết nối`, `Mất kết nối`, `Đã nộp bài`), watcher `attemptStarted` & `daNopBai`.
12. [GiamSatThi/index.vue](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue) — Cập nhật đếm và bộ lọc `connectingCount` / `offlineCount` / khởi tạo `webcamStatus` khớp `'camera_ready'` và `'not_started'`.
13. [webrtc-phase2.test.js](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/tests/webrtc-phase2.test.js) — Bổ sung 5 unit/integration test cho batcher, `429`/`503` retry, early candidates khi `getRtcConfiguration()` đang chờ, `attemptStarted=false` + ma trận 8 trạng thái UI, và luồng Offer/Answer >12 KB + 40 SV phân trang.

> **Ràng buộc đã tuân thủ:** Không chạy `git commit` / `git push` / deploy Vercel hoặc Render; không sửa `.env`; không chạm database Neon/MySQL thực tế; không nới lỏng rule bảo mật hay rate limit trong `AppServiceProvider.php`.

---

## 3. Kết quả kiểm thử thực tế sau chỉnh sửa cuối cùng

### 3.1. Bộ kiểm thử tự động & Build
| Kiểm tra | Lệnh thực thi | Kết quả quan sát thực tế |
|---|---|---|
| **Backend Laravel (SQLite :memory:)** | `cd "D:\Capstone 1\Smart-Classroom-Monitor\be"; php artisan test --compact` | **111 passed (1000 assertions), 0 failed** trong **6.53s** |
| **Frontend Unit Tests (Node test runner)** | `cd "D:\Capstone 1\Smart-Classroom-Monitor\fe"; npm run test:unit` | **29 passed, 0 failed** trong **756.80ms** |
| **Frontend Production Build (Vite)** | `cd "D:\Capstone 1\Smart-Classroom-Monitor\fe"; npm run build` | **191 modules transformed**, build thành công trong **4.11s** |

### 3.2. Kiểm thử E2E cô lập với 2 trình duyệt Chrome thật + Laravel Reverb + SQLite tạm
Các kịch bản chạy bằng `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` trên stack cô lập (`php -S`, `php artisan reverb:start`, `vite`), sau đó dọn sạch tiến trình và file SQLite tạm:

1. **TC-01 + TC-03 (Giảng viên vào trước, Sinh viên bật camera sau — KHÔNG cảnh báo vi phạm):**
   - Trước khi Sinh viên tham gia thi: Giảng viên hiển thị `badge: "Chưa tham gia thi"`, `overlay: "Chưa tham gia thi"` (không báo nhầm `Mất kết nối`).
   - Sau khi Sinh viên mở phòng thi và bật webcam (trước khi MediaPipe AI nạp xong và không cần bất kỳ cảnh báo nào):
     - `streamReadyToSenderInit`: **1.2 ms** (giảm từ 8,509.8 ms trước khi sửa vì không còn bị MediaPipe chặn).
     - `senderInitToCameraReadySent`: **1,034.3 ms** (gồm subscribe Reverb + `/api/broadcasting/auth` + HTTP `camera_ready`).
     - `cameraReadyReceivedToFirstFrame` (phía Giảng viên): **3,007.8 ms** (`cameraReadyToOfferAnswer: 2,921.3 ms`, `offerAnswerToConnected: 7.1 ms`, `connectedToFirstFrame: 79.4 ms`).
     - Trạng thái Media & RTP thật qua `RTCPeerConnection.getStats()`:
       - UI Giảng viên: `badge: "Đang truyền webcam"`, `isLive: true`, `videoWidth: 640`, `videoHeight: 480`, `readyState: 4`, `paused: false`.
       - Inbound (GV): `connectionState: "connected"`, `iceConnectionState: "connected"`, `signalingState: "stable"`, `framesDecoded: 105`, `bytesReceived: 290,869`, `framesPerSecond: 20`, `currentRoundTripTime: 0.001`.
       - Outbound (SV): `framesEncoded: 106`, `bytesSent: 293,412`.
       - Tín hiệu HTTP `/api/webrtc/signal` đã gom nhóm (chỉ 4–6 request `200 OK` mỗi bên, `0` lỗi `429`/`500`/`503`).
2. **TC-07 (Giảng viên F5 trang giữa phiên):**
   - Giảng viên reload trang trong khi Sinh viên vẫn đang thi bình thường → tự thương lượng lại mà không cần Sinh viên thao tác: `badge: "Đang truyền webcam"`, `isLive: true`, `videoWidth: 640`, `framesDecoded: 105`.
3. **TC-02 (Sinh viên bắt đầu thi trước khi Giảng viên mở `GiamSatThi`):**
   - Sinh viên vào thi trước (`svStarted: true`); sau đó Giảng viên mới mở `GiamSatThi` → tự động nhận Offer/Answer và hiển thị video trực tiếp: `badge: "Đang truyền webcam"`, `isLive: true`, `videoWidth: 640`, `framesDecoded: 6`, `bytesReceived: 21,965`, `offerAnswerToConnected: 80.7 ms`, `connectedToFirstFrame: 83.8 ms`.
4. **TC-10 (Sinh viên nộp bài):**
   - Ngay khi Sinh viên xác nhận nộp bài → `studentSender.disconnect()` ngắt kết nối ngay trước dialog hoàn tất; ô camera phía Giảng viên chuyển sang `badge: "Tắt cam"`, `overlay: "Camera đã tắt"`, `liveCount: 0` (và sẽ chuyển `"Đã nộp bài"` theo chu kỳ đồng bộ trạng thái nộp bài).
5. **TC-11 (`LAB_NO_CAMERA`):**
   - Kiểm tra cả 2 lượt chạy độc lập cho kết quả `0` request tới `/api/webrtc/` và `0` `RTCPeerConnection`.

---

## 4. Các kịch bản chưa thể xác minh trên máy cục bộ (`BLOCKED`) & Hướng dẫn triển khai Production

| Kịch bản / Điều kiện | Trạng thái | Lý do kỹ thuật |
|---|---|---|
| **Khác mạng / Symmetric NAT qua Internet thực tế (`TC-06`) & Relay qua TURN server** | **BLOCKED** | Môi trường local chỉ có 1 máy/1 host mạng nội bộ và production chưa cấu hình TURN server (`WEBRTC_TURN_URLS` / `WEBRTC_TURN_SECRET`). |
| **40+ Chrome thật nối đồng thời & Phần cứng webcam thật nhiều máy** | **BLOCKED** | Kiểm thử đồng thời 40 SV ở mức code đã kiểm qua Node unit test (`webrtc-phase2.test.js`); việc chạy 40 phiên Chrome có webcam vật lý cần nhiều thiết bị thực tế. |
| **Xác minh thực tế bên trong Docker Render (`start.sh`)** | **BLOCKED** | Không build/deploy lại container Render theo ràng buộc giữ nguyên môi trường production. |

### Checklist cần thực hiện khi bạn chuẩn bị deploy (do bạn tự thực hiện)
1. **Trên Render (Backend env vars):** kiểm tra hoặc đặt bổ sung:
   - `REVERB_INTERNAL_HOST=127.0.0.1`, `REVERB_INTERNAL_PORT=8080`, `REVERB_INTERNAL_SCHEME=http` (giữ `REVERB_HOST`, `REVERB_PORT=443`, `REVERB_SCHEME=https` cho browser).
   - `REVERB_MAX_REQUEST_SIZE=131072`, `REVERB_APP_MAX_MESSAGE_SIZE=131072`.
   - Cấu hình TURN cho môi trường khác mạng / 4G / Firewall đại học (`WEBRTC_TURN_URLS`, `WEBRTC_TURN_SHARED_SECRET`, `WEBRTC_TURN_TTL_MINUTES`, hoặc fallback tĩnh `WEBRTC_TURN_USERNAME` + `WEBRTC_TURN_CREDENTIAL`).
2. **Kiểm tra thủ công sau khi bạn chủ động deploy:**
   - Mở 1 máy Sinh viên qua mạng 4G/Wi-Fi khác và 1 máy Giảng viên qua Wi-Fi trường/nhà; bật webcam Sinh viên không kích hoạt cảnh báo vi phạm → xác nhận `/api/webrtc/ice-config` trả kèm TURN và trên `chrome://webrtc-internals` có selected candidate pair thành công (P2P `srflx`/`prflx` hoặc `relay` qua TURN).
