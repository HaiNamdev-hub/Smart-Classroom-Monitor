# Báo cáo tối ưu kết nối WebRTC chọn lọc (`SELECTIVE WEBCAM CONNECTION`)

## 1. Nguyên nhân gốc rễ khiến nhiều ô Sinh viên tự kết nối sớm

Trong baseline `581014a` (đã khôi phục tại `262801b`):

1. `GiamSatThi/index.vue` phân trang 9 ô `<StudentCamera>` trên Trang 1 bất kể Sinh viên đã vào thi hay đã bật camera chưa.
2. `StudentCamera.vue` gọi `startWatching()` ngay trong `onMounted()`, dẫn tới `teacherReceiver.watchStudent(sinhVienId, ...)`.
3. `TeacherReceiver.watchStudent()` gọi vô điều kiện `this.sendRequestOfferWithRetry(sId)` ngay khi kênh Echo subscribed -> gửi loạt `request_offer`, chạy `retryTimer` (`4000ms x 3`), bật trạng thái `'connecting'` (`Đang kết nối camera...` / `mini-spinner`), và chạy `connectingTimer` (`10s`) cho cả những Sinh viên chưa tham gia thi hoặc chưa bật camera.
4. `GiangVienApiController::chiTietPhien()` trước đây luôn trả `'trangThaiCamera' => $studentCameraRequired ? 'unknown' : 'not_required'`, không phản ánh trạng thái camera đã sẵn sàng (`'ready'`), đang chờ (`'waiting'`), hay đã tắt (`'stopped'`), nên khi Giảng viên F5/reload không biết Sinh viên nào thực sự đang phát webcam.
5. `GiamSatThi/index.vue` gọi `teacherReceiver.watchSessionAlerts(...)` cho toàn bộ danh sách Sinh viên trong lớp (kể cả Sinh viên chưa vào thi hoặc đã nộp bài), phát sinh hàng loạt subscribe WebSocket và request `/api/broadcasting/auth` không cần thiết.
6. `TeacherReceiver.stopWatching()` không gọi `stopListening('.webrtc.signal', conn.signalHandler)` trên kênh dùng chung, và `LamBaiKiemTra/index.vue` chưa chủ động gọi `studentSender.disconnect()` ngay trong `submitExam()`.

## 2. Danh sách file đã sửa và test bổ sung

| STT | File | Thay đổi chính |
| --- | --- | --- |
| 1 | `be/app/Http/Controllers/WebRtcSignalController.php` | Import `Cache`; ghi cache `webrtc:cam:{phienId}:{sinhVienId}` với giá trị `'ready'` (khi nhận `camera_ready` hoặc `offer`) và `'stopped'` (khi nhận `camera_stopped`), TTL 45 phút (bọc `try/catch`). |
| 2 | `be/app/Http/Controllers/GiangVienApiController.php` | Import `Cache`; trong `chiTietPhien()`, tính `'trangThaiCamera'` theo thứ tự `'not_required'`, `'stopped'` (đã nộp/khóa), `'waiting'` (chưa có lượt thi/profile), hoặc đọc trạng thái cached `'ready' | 'stopped' | 'waiting'`. |
| 3 | `fe/src/services/webrtc/teacherReceiver.js` | Thêm DI `deps` tùy chọn; reference-count kênh trong `retainChannel`/`releaseChannel`; thêm `eligible` & `autoConnect` (mặc định `false`), `updateWatchEligibility()`, `onCameraReady`; kiểm tra `conn.channel?.subscribed === true || Boolean(conn.channel?.subscription?.subscribed)` (tránh nhầm method `.subscribed()` thành `true`); thêm guard `conn.disposed`; gỡ đúng `conn.signalHandler` bằng `stopListening('.webrtc.signal', conn.signalHandler)` khi `stopWatching()`. |
| 4 | `fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue` | Thêm `localCameraReady`, `isEligible`, `canAutoConnect`; khởi tạo trạng thái `'not_started'` (`Chưa tham gia thi` / badge `Chưa thi`) cho Sinh viên chưa có lượt thi, `'waiting'` (`Chờ Sinh viên bật camera` / badge `Chờ camera`) khi đã vào thi nhưng chưa sẵn sàng camera; watcher phản ứng theo `attemptStarted`, `trangThaiCamera`, `daNopBai`, `biKhoa`, `yeuCauCamera` để giải phóng `RTCPeerConnection`/timer/stream ngay khi không còn hợp lệ hoặc không tự gửi `request_offer` khi chưa đủ điều kiện; emit `'camera-ready'`. |
| 5 | `fe/src/components/GiangVien/GiamSatThi/index.vue` | Gắn `@camera-ready="handleStudentCameraReady"` giữ đồng bộ trạng thái camera/lượt thi khi polling 15s mà không remount ô đang live; tính trạng thái `'not_started'` vào thống kê/lọc offline; giới hạn `watchSessionAlerts` chỉ subscribe cho `student.attemptStarted && !student.daNopBai`. |
| 6 | `fe/src/components/SinhVien/LamBaiKiemTra/index.vue` | Trong `submitExam()`, sau khi nộp bài thành công gọi `stopWebRtcSessionBootstrap()`, đặt `webrtcConnected.value = false`, `examCameraStream.value = null`, và gọi `studentSender.disconnect()`. |
| 7 | `be/tests/Feature/SelectiveWebcamConnectionTest.php` | Thêm feature test backend kiểm tra `chiTietPhien()` và cache `WebRtcSignalController` cho các trạng thái `'waiting'`, `'ready'`, `'stopped'`, `'not_required'`. |
| 8 | `fe/tests/selective-webcam.test.js` | Thêm unit test `TeacherReceiver` cho `TC01`–`TC07` và kiểm tra đợi Echo `subscription_succeeded` trước khi gửi `request_offer` ở `TC06`. |

> **Xác nhận giữ nguyên cơ chế WebRTC gốc (`581014a`):** Không chỉnh sửa `studentSender.js`, `iceConfig.js`, `sdpDiagnostics.js`, `WebRtcIceConfigController.php`, `WebRtcSignalEvent.php`, `SinhVienKiemTraController.php`, `config/reverb.php`, `config/broadcasting.php`, `config/services.php`, `docker/start.sh`, `AppServiceProvider.php`, `.env`, cấu hình STUN/TURN, SDP Offer/Answer, ICE Candidate, retry `4000ms x 3`, hay UI timeout `10s`.

## 3. So sánh điều kiện khởi tạo trước và sau khi sửa

| Trạng thái Sinh viên | Trước khi sửa (`581014a`) | Sau khi sửa (Selective WebRTC) |
| --- | --- | --- |
| Chưa vào thi (`attemptStarted = false`) | Mount trên trang hiện tại -> gửi `request_offer`, chạy `retryTimer` (`4000ms x 3`), bật `connectingTimer` (`10s`), hiện spinner `Đang kết nối camera...` | `0 RTCPeerConnection`, `0 request_offer`, `0 ICE candidate`, `0 retryTimer`, `0 connectingTimer`, không spinner, hiển thị `Chưa tham gia thi` (`Chưa thi`) |
| Đã vào thi, chưa bật camera (`attemptStarted = true`, chưa `camera_ready`) | Gửi `request_offer` và chạy retry/timeout 10s ngay khi mount | `0 RTCPeerConnection`, `0 request_offer`, `0 timers`, chờ thụ động sự kiện `camera_ready`, hiển thị `Chờ Sinh viên bật camera` (`Chờ camera`) |
| Đã vào thi + bật camera (`camera_ready` / `trangThaiCamera = 'ready'`) | Gửi `request_offer` -> Offer/Answer -> P2P | Tự động khởi tạo kết nối WebRTC **chỉ cho Sinh viên đó**; các ô đang live giữ nguyên stream |
| Đã nộp bài / bị khóa / `LAB_NO_CAMERA` | Chỉ ngắt nếu nhận `camera_stopped` hoặc unmount; Student chưa `disconnect()` khi nộp bài | Backend trả `'stopped'` hoặc `'not_required'`; Teacher ngắt PC/timer/stream/listener `.webrtc.signal`; Student gọi `studentSender.disconnect()` khi nộp bài; `LAB_NO_CAMERA` không khởi tạo WebRTC |
| Kênh WebSocket cảnh báo (`watchSessionAlerts`) | Subscribe tất cả Sinh viên trong lớp (ví dụ 40 kênh cho 40 Sinh viên) | Chỉ subscribe cho Sinh viên có `attemptStarted && !daNopBai` |

## 4. Kết quả kiểm thử (chạy sau lần chỉnh sửa code cuối cùng)

### 4.1. Automated Backend & Frontend Unit Tests + Production Build

- Backend PHPUnit (`php artisan test --compact` trong `be/`): **107 passed (972 assertions), 0 failed** (`7.26s`), gồm cả `SelectiveWebcamConnectionTest`.
- Frontend Unit Test (`npm run test:unit` trong `fe/`): **22 passed, 0 failed** (`666.23ms`), trong đó `fe/tests/selective-webcam.test.js` pass 4/4 test (`TC01`–`TC07` + async subscribe `TC06`).
- Production Build (`npm run build` trong `fe/`): **186 modules transformed**, hoàn tất trong `3.85s`, không có lỗi.

### 4.2. End-to-End đa trình duyệt Chromium (`run_selective_e2e.mjs`: Laravel + Reverb + Vite + 3 phiên Chromium độc lập)

Chạy kiểm thử với lớp **40 Sinh viên** (`9` ô/trang, `SV3` đã vào thi nhưng chưa bật camera, `39` Sinh viên còn lại ban đầu chưa thi) + 1 phiên `LAB_NO_CAMERA`:

| Case | Mô tả | Trạng thái | Bằng chứng quan sát trực tiếp từ E2E (`task-3419`) |
| --- | --- | --- | --- |
| **TC01** | GV mở trang giám sát 40 SV chưa thi/chưa bật cam | **PASS** | `cardCount: 9`, `spinners: 0`, `pcs: 0`, `teacherSignalPostCount: 0`; các SV chưa thi hiện `Chưa tham gia thi` (`Chưa thi`). |
| **TC02** | SV1 vào thi và bật camera | **PASS** | Chỉ khởi tạo 1 `RTCPeerConnection` cho SV1 (`pcsCount: 1`, `state: "connected"`, `ice: "connected"`, `framesDecoded: 4`, `bytesReceived: 13687`, `elapsedMs: 9744`), badge SV1 = `TRỰC TIẾP`, `spinners: 0`; SV2 vẫn `Chưa thi`, SV3 vẫn `Chờ camera`. |
| **TC03** | SV2 vào thi và bật camera khi SV1 đang live | **PASS** | Chỉ thêm `PC #2` cho SV2 (`pcsCount: 2`, cả 2 `connected`), cả SV1 và SV2 hiển thị `TRỰC TIẾP`, không làm gián đoạn kết nối SV1. |
| **TC04** | SV3 có lượt thi nhưng chưa bật camera | **PASS** | SV3 hiển thị `Chờ Sinh viên bật camera` (`Chờ camera`), `0` PeerConnection, không hiện loading spinner. |
| **TC05** | SV1 nộp bài kiểm tra | **PASS** | SV1 ngắt `studentSender`, PeerConnection phía SV1 đóng (`pcsStates: ["closed", "connected"]`), SV1 chuyển `Tắt cam` -> `Đã nộp bài`, SV2 giữ nguyên `TRỰC TIẾP`. |
| **TC06** | GV reload trang khi SV2 đang live | **PASS** | Tự kết nối lại **chỉ** SV2 (`pcsCount: 1`, `state: "connected"`, `framesDecoded: 3`, `elapsedMs: 8699`), SV1 vẫn `Đã nộp bài`, SV3 vẫn `Chờ camera`. |
| **TC07** | GV chuyển sang Trang 2 (9 SV chưa thi) rồi quay lại Trang 1 | **PASS** | Ở Trang 2: `page2Signals: 0`, `page2PcsCount: 1` (chỉ còn PC cũ đã `closed` của SV2, không tạo PC mới). Khi quay lại Trang 1: SV2 tự nối lại `TRỰC TIẾP` (`framesDecoded: 5`, PC cuối `connected` + `stable`). |
| **TC08** | Truyền webcam P2P cùng mạng (loopback Chrome headless) | **PASS** | Xác nhận trên cùng máy (`127.0.0.1` LAN/loopback) giữa 3 phiên Chromium độc lập (`framesDecoded > 0`). |
| **TC09** | Truyền webcam giữa 2 máy khác mạng Internet thực tế | **BLOCKED** | Chưa thể kiểm chứng trong môi trường local do không có 2 mạng Internet vật lý khác nhau / thiết bị từ xa trong sandbox. |
| **TC10** | Nhiều Sinh viên bật AI + truyền webcam đồng thời trên thiết bị thật | **BLOCKED** | Mới kiểm chứng tối đa 2 luồng camera + MediaPipe/TensorFlow chạy đồng thời trên Chromium headless (`TC03`); chưa test tải thực tế nhiều máy/webcam vật lý. |
| **TC11** | Phiên thi `LAB_NO_CAMERA` kể cả khi SV đã có lượt thi | **PASS** | Giao diện giám sát không tạo `RTCPeerConnection` (`pcsCount: 0`) và `0` request `/api/webrtc/signal` (`signalPosts: 0`). |

### 4.3. So sánh tài nguyên Trước vs Sau (lớp 40 Sinh viên, Trang 1 = 9 ô)

| Chỉ số khi GV mở/reload trang giám sát | Trước (`581014a`) | Sau (Selective WebRTC) |
| --- | --- | --- |
| `RTCPeerConnection` khởi tạo cho SV chưa thi / chưa bật cam | Phụ thuộc Offer đến sau | `0` (`pcs: 0` tại `TC01+TC04`, `page2Signals: 0` tại `TC07`) |
| Request `request_offer` khi 0 SV bật camera | `9` lần ban đầu + tối đa `27` retry (`4000ms x 3`) | `0` (`teacherSignalPostCount: 0`) |
| Timer timeout `10s` & loading spinner chạy khi mở trang | `9` ô đồng loạt (`10s` countdown + spinner) | `0` (`spinners: 0`) |
| Kênh WebSocket cảnh báo `watchSessionAlerts` | `40` kênh (cả SV chưa vào thi) | Chỉ SV `attemptStarted && !daNopBai` (`1` ở `TC01`, `2` ở `TC06` với SV2+SV3) |
| Kết nối khi 1 SV đang live (`TC06` reload) | Tốn signal/timer thêm cho 8 ô chưa thi/chưa bật cam | Chỉ `1` PC cho SV2 đang live (`elapsedMs: 8699`, `framesDecoded: 3`) |

## 5. Lưu ý phạm vi kiểm chứng & ràng buộc đã tuân thủ

- **Chưa kiểm chứng cross-network thực tế (`TC09`) và đa thiết bị phần cứng thật (`TC10`):** Các bài test E2E đã chạy trên môi trường local (`127.0.0.1`) với `--use-fake-device-for-media-stream`; kết nối qua 2 mạng Internet khác nhau cần được kiểm tra thủ công sau khi triển khai.
- **Tất cả ràng buộc nghiêm ngặt đều được giữ nguyên:** Không thực hiện `git commit`, `git push`, `git pull`, `git merge`, không sửa `.env`, không cấu hình TURN, không migrate/seed DB thật, không deploy Render/Vercel.
