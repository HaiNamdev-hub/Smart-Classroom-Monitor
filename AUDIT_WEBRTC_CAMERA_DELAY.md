# Báo Cáo Audit Chuyên Sâu: Độ Trễ Kết Nối Camera WebRTC Realtime (Smart Classroom Monitor)

> **Trạng thái hiện tại:** Đã hoàn tất phân tích ở chế độ **chỉ đọc (READ-ONLY)**. Chưa sửa bất kỳ file mã nguồn, database, `.env` hay Git nào. Tài liệu này tổng hợp đầy đủ nguyên nhân gốc, vị trí mã nguồn chính xác và phương án xử lý triệt để để bạn xem xét trước khi triển khai.

---

## 1. Root Cause đã xác minh & Giả thuyết cần kiểm chứng runtime

### A. Các Root Cause ĐÃ XÁC MINH từ mã nguồn thực tế

#### RC-1: `startExam()` phía Backend truy vấn sai hoa/thường (`'DANG_DIEN_RA'`) và thiếu phạm vi lớp (`lop_hoc_id`)
- **Vị trí:** [`be/app/Http/Controllers/SinhVienKiemTraController.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Http/Controllers/SinhVienKiemTraController.php#L624-L627)
- **Thực tế trong code:**
  ```php
  $activeSession = DB::table('phien_giam_sat')
      ->where('bai_tap_id', $baiTapId)
      ->where('trang_thai', 'DANG_DIEN_RA')
      ->first(['id', 'ten_phien', 'trang_thai']);
  ```
- **Vấn đề:**
  1. Toàn bộ phần còn lại của hệ thống (`show()` dòng 441, `examViolationState()` dòng 1354, `batDauPhien()` dòng 1057, `WebRtcSignalController.php` dòng 71, `routes/channels.php` dòng 25 và 70) đều dùng giá trị chữ thường `'dang_dien_ra'`. Nếu database dùng collation phân biệt hoa/thường (ví dụ PostgreSQL hoặc SQLite), query này **luôn trả về `null`**.
  2. Query chỉ lọc `where('bai_tap_id', $baiTapId)`, thiếu `orWhere('lop_hoc_id', $assignment->lop_hoc_id)` (khác với `show()` dòng 443–444 và `examViolationState()` dòng 1356–1357). Nếu phiên giám sát được tạo ở cấp lớp, `POST /bat-dau` cũng trả `phienGiamSat: null`.
- **Hệ quả:** Khi SV bấm bắt đầu bài thi (`beginExamWhenReady()`), `phienGiamSatId` có thể bị `null` → `initWebRtcIfReady()` thất bại → bị đẩy sang polling 5 giây (`sessionBootstrap.js`) hoặc chỉ được đánh thức ngay khi phát sinh cảnh báo/rời tab gọi `resumeMonitoring()`.

#### RC-2: Phân trang 9 ô + sắp xếp ưu tiên vi phạm phía Giảng viên khiến `<StudentCamera>` của SV ở trang 2+ chỉ mount SAU KHI có cảnh báo
- **Vị trí:** [`fe/src/components/GiangVien/GiamSatThi/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue#L156-L172), [dòng 299](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue#L299), [dòng 381–400](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue#L381-L400) và [`StudentCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue#L388-L399)
- **Thực tế trong code:**
  - `cameraPageSize = 9` và lưới chỉ render `<StudentCamera v-for="st in visibleCameraStudents" ... />`.
  - `teacherReceiver.watchStudent()` chỉ được gọi khi `StudentCamera.vue` `onMounted()`, và bị tắt bằng `teacherReceiver.stopWatching()` khi `onBeforeUnmount()`.
  - Hàm sắp xếp `filteredStudents` gán độ ưu tiên:
    - `biKhoa` → `0`
    - `SCREENSHOT_SHORTCUT_DETECTED` hoặc `soLanDienThoai > 0` → `1`
    - `soLanCamera > 0` → `2`
    - `soLanViPham > 0` → `3`
    - Bình thường → `4`
- **Hệ quả:** Sinh viên từ thứ tự thứ 10 trở đi không có kết nối WebRTC nào cho tới khi nhảy lên trang 1 (hoặc GV chuyển trang). Khi SV đó vi phạm rời tab / điện thoại / camera, `watchSessionAlerts()` (đăng ký cho toàn lớp ở dòng 493) hoặc `sessionRefreshTimer` 15s (dòng 589–591) cập nhật bộ đếm → `filteredStudents` đẩy SV đó lên Top 9 → `<StudentCamera>` mới mount lần đầu → camera mới bắt đầu kết nối và xuất hiện.

#### RC-3: Deadlock giữa `seenOfferChecksums` trên `TeacherReceiver` và `createAndSendOffer(false)` trên `StudentSender`
- **Vị trí:**
  - [`fe/src/services/webrtc/teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L135), [dòng 165–189](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L165-L189), [dòng 214–221](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L214-L221), [dòng 320–323](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L320-L323)
  - [`fe/src/services/webrtc/studentSender.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSender.js#L216-L241)
- **Thực tế trong code:**
  - `TeacherReceiver.onSubscribed` (dòng 135) và `case 'camera_ready'` (dòng 220) gọi `sendRequestOfferWithRetry(sinhVienId)` với **`restart = false` (mặc định)**. Các lần retry sau mỗi `4000ms` (tối đa 3 lần) giữ nguyên `restart = false`.
  - Khi nhận `request_offer` với `restart = false`, `StudentSender.createAndSendOffer(false)` nếu thấy `currentPc` đang `'connected'`/`'connecting'` (dòng 227–231) hoặc `signalingState === 'have-local-offer'` (dòng 234–237) sẽ **không tạo Offer mới** mà gửi lại đúng `currentPc.localDescription.toJSON()` cũ.
  - Phía `TeacherReceiver.handleOffer()` (dòng 320–323) kiểm tra `if (conn.seenOfferChecksums.has(diagnostics.checksum)) return;` và **vứt bỏ âm thầm** mọi Offer có SHA-256 checksum đã từng thấy.
- **Hệ quả:** Nếu Offer #1 đã qua `handleOffer()` (ví dụ khi ICE bị rớt hoặc chưa kịp kết nối trước khi retry), tất cả các lần retry `request_offer` với `restart = false` đều bị bỏ qua âm thầm, kéo dài thời gian chờ ít nhất 12s (3 × 4000ms) + 6s recovery (`scheduleConnectionRecovery` dòng 382–395) hoặc báo `Chưa nhận được tín hiệu`.

#### RC-4: Timeout UI 10s trong `StudentCamera.vue` ngắn hơn chu kỳ retry 12s & tự xóa `srcObject` khi track còn `muted`
- **Vị trí:** [`fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue#L19), [dòng 223–285](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue#L223-L285), [dòng 451–460](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue#L451-L460)
- **Thực tế trong code:**
  - `startConnectingTimeout()` đặt hạn cứng `10000ms` (10s), trong khi `TeacherReceiver.sendRequestOfferWithRetry()` có 3 vòng retry × `4000ms` = 12s.
  - `updateVideoStatus()` chỉ chuyển `connectionStatus = 'connected'` khi **`peerConnected && videoTracks.some(t => t.readyState === 'live' && !t.muted)`**.
  - Cho tới trước khi `connectionStatus === 'connected'`, thẻ `<video>` bị đặt `display: none` (dòng 455).
  - Nếu hết 10s mà track vẫn `muted` (frame đầu đến trễ qua mạng internet/STUN) hoặc retry đang chạy, `connectingTimer` nổ và gọi `clearRemoteStream()` (`stream.value = null; videoRef.value.srcObject = null`) **mà không đóng hay restart `RTCPeerConnection` ở `TeacherReceiver`**.
- **Hệ quả:** UI báo `Chưa nhận được tín hiệu` / `Mất kết nối` sớm ngay trong lúc WebRTC còn đang thương lượng hoặc vừa kết nối xong nhưng frame đầu đến chậm.

#### RC-5: Rò rỉ listener `.webrtc.signal` khi `stopWatching()` dùng chung channel với `watchSessionAlerts()`
- **Vị trí:** [`fe/src/services/webrtc/teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L32-L79), [dòng 122–129](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L122-L129), [dòng 475–489](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L475-L489)
- **Thực tế trong code:**
  - `watchSessionAlerts()` retain kênh `exam-monitor.{phienId}.student.{id}` (`references = 1`) cho tất cả SV. `watchStudent()` tiếp tục `retainChannel()` (`references = 2`) và gọi `conn.channel.listen('.webrtc.signal', ...)`.
  - Trong `stopWatching()`, `releaseChannel()` giảm `references` từ `2` xuống `1` nên **không gọi `echo.leave()`**, đồng thời `stopWatching()` **không gọi `conn.channel.stopListening('.webrtc.signal', ...)`**.
- **Hệ quả:** Mỗi lần unmount/remount `<StudentCamera>` (chuyển trang, tìm kiếm, đổi bộ lọc, re-sort), listener `.webrtc.signal` bị gắn chồng nhiều bản trên cùng một object channel → một signal từ SV kích hoạt `handleStudentSignal` nhiều lần song song.

#### RC-6: WebRTC bị chặn bởi thời gian tải 2 model MediaPipe WASM/TFLite & thiếu TURN server
- **Vị trí:**
  - [`fe/src/components/SinhVien/LamBaiKiemTra/GiamSatCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/GiamSatCamera.vue#L451-L533)
  - [`fe/src/components/SinhVien/LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L389-L444), [dòng 831–875](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L831-L875)
  - [`be/app/Http/Controllers/WebRtcIceConfigController.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Http/Controllers/WebRtcIceConfigController.php#L10-L42)
- **Thực tế trong code:**
  - `GiamSatCamera.vue` phát `stream-ready` ở dòng 482 nhưng chỉ phát `camera-state: true` ở dòng 533 sau khi tải xong MediaPipe WASM (`FilesetResolver`), `FaceDetector` và `ObjectDetector` từ `storage.googleapis.com`.
  - `LamBaiKiemTra/index.vue` chặn `beginExamWhenReady()` (`POST /bat-dau`) bằng `cameraReady.value`, và chặn `initWebRtcIfReady()` bằng `officialExamActive.value` (`IN_PROGRESS`). Vì vậy toàn bộ độ trễ tải AI model cộng dồn vào thời điểm bắt đầu WebRTC.
  - `WebRtcIceConfigController.php` chỉ trả về Google STUN khi chưa có `WEBRTC_TURN_URLS` + `WEBRTC_TURN_SHARED_SECRET`, khiến giao diện báo *"TURN chưa được cấu hình, kết nối chỉ có STUN"*.

#### RC-7: Gửi từng ICE candidate qua HTTP riêng lẻ dễ chạm rate limit `180 req/phút/user`
- **Vị trí:**
  - [`fe/src/services/webrtc/studentSender.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSender.js#L173-L177), [dòng 346–358](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSender.js#L346-L358)
  - [`fe/src/services/webrtc/teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L264-L268), [dòng 418–432](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L418-L432)
  - [`be/app/Providers/AppServiceProvider.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Providers/AppServiceProvider.php#L58-L61)
  - [`be/app/Events/WebRtcSignalEvent.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Events/WebRtcSignalEvent.php#L12)
- **Thực tế trong code:** Mỗi `onicecandidate` gọi 1 `POST /api/webrtc/signal` riêng lẻ, broadcast đồng bộ (`ShouldBroadcastNow`) sang Reverb. Với 9 SV đồng thời trên trang 1 (mỗi kết nối ~5–15 candidates + request_offer + answer), chỉ riêng 1 tài khoản Giảng viên đã dễ chạm ngưỡng `180 req/phút/user` của `RateLimiter::for('webrtc-signal')`. Các candidate bị HTTP 429 chỉ log `console.warn` rồi mất.

### B. Các giả thuyết CHƯA XÁC MINH runtime (cần đo log thực tế)

1. **Tác động của Symmetric NAT / Firewall mạng thực tế:** Cần đo tỷ lệ ICE candidate pair thất bại khi 2 peer khác mạng LAN/Wi-Fi/4G để xác định phần trễ/rớt do thiếu TURN so với lỗi signaling.
2. **Tài nguyên Render container & biến môi trường deploy:** Trên cấu hình [`be/docker/supervisord.conf`](file:///D:/Capstone/Smart-Classroom-Monitor/be/docker/supervisord.conf) (`php-fpm`, `reverb`, `nginx` chung 1 container) và [`be/docker/start.sh`](file:///D:/Capstone/Smart-Classroom-Monitor/be/docker/start.sh#L8-L14), cần xác nhận log production không có request timeout/treo khi broadcast đồng bộ nhiều signal hoặc lệch `REVERB_APP_KEY` (lưu ý [`be/.env`](file:///D:/Capstone/Smart-Classroom-Monitor/be/.env#L32-L64) local đang để `BROADCAST_CONNECTION=log` và key `mrpiotqdfzj0ssjgazse`, khác `wb5jfofeqpobmdzyoz0i` ở `start.sh` và `reverb.js`).
3. **Ảnh hưởng của `display: none` tới `<video>` decode frame đầu tiên:** Cần kiểm chứng trên Chrome/Edge/Safari xem việc giữ `<video>` ở `display: none` trước lúc `connected` có làm chậm event `unmute` hoặc render frame đầu hay không.

---

## 2. Tổng hợp File path, tên hàm và số dòng code liên quan

| Nhóm | File | Hàm / Biểu tượng | Dòng |
| :--- | :--- | :--- | :--- |
| Sinh viên | [`fe/src/components/SinhVien/LamBaiKiemTra/GiamSatCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/GiamSatCamera.vue#L431-L557) | `startCamera()` | 431–557 |
| Sinh viên | [`fe/src/components/SinhVien/LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L389-L444) | `initWebRtcIfReady()`, `startWebRtcSessionBootstrap()`, `handleCameraStreamReady()` | 389–444 |
| Sinh viên | [`fe/src/components/SinhVien/LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L506) | `officialExamActive` | 506 |
| Sinh viên | [`fe/src/components/SinhVien/LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L654-L659) | `handleCameraWarning()` → `resumeMonitoring()` | 654–659 |
| Sinh viên | [`fe/src/components/SinhVien/LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L831-L884) | `beginExamWhenReady()` | 831–884 |
| Sinh viên | [`fe/src/components/SinhVien/LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L1237-L1250) | `fetchViolationState()` | 1237–1250 |
| Sinh viên | [`fe/src/components/SinhVien/LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L1337-L1431) | `resumeMonitoring()`, `handleVisibilityChange()` | 1337–1431 |
| Sinh viên | [`fe/src/services/webrtc/studentSender.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSender.js#L39-L103) | `init()`, `subscribeChannel()` | 39–103 |
| Sinh viên | [`fe/src/services/webrtc/studentSender.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSender.js#L152-L262) | `setupPeerConnection()`, `scheduleRecovery()`, `createAndSendOffer()` | 152–262 |
| Sinh viên | [`fe/src/services/webrtc/sessionBootstrap.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/sessionBootstrap.js#L6-L58) | `createWebRtcSessionBootstrap()` | 6–58 |
| Giảng viên | [`fe/src/components/GiangVien/GiamSatThi/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue#L156-L172) | Render `visibleCameraStudents` (`<StudentCamera>`) | 156–172 |
| Giảng viên | [`fe/src/components/GiangVien/GiamSatThi/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue#L299-L400) | `cameraPageSize`, `filteredStudents`, `visibleCameraStudents` | 299, 378–400 |
| Giảng viên | [`fe/src/components/GiangVien/GiamSatThi/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue#L457-L597) | `fetchSessionDetail()`, `openZoomModal()`, `sessionRefreshTimer` | 457–597 |
| Giảng viên | [`fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue#L19) | `<video>` `active` class (`display: none`) | 19, 451–460 |
| Giảng viên | [`fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue#L223-L285) | `updateVideoStatus()`, `observeRemoteStream()`, `startConnectingTimeout()` | 223–285 |
| Giảng viên | [`fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue#L301-L399) | `playVideoSafely()`, `startWatching()`, `onMounted()`, `onBeforeUnmount()` | 301–399 |
| Giảng viên | [`fe/src/services/webrtc/teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L32-L79) | `retainChannel()`, `releaseChannel()`, `watchSessionAlerts()` | 32–79 |
| Giảng viên | [`fe/src/services/webrtc/teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L85-L189) | `watchStudent()`, `sendRequestOfferWithRetry()` | 85–189 |
| Giảng viên | [`fe/src/services/webrtc/teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L214-L326) | `handleStudentSignal()`, `handleOffer()` | 214–326 |
| Giảng viên | [`fe/src/services/webrtc/teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js#L382-L489) | `scheduleConnectionRecovery()`, `stopWatching()` | 382–489 |
| Shared ICE | [`fe/src/services/webrtc/iceConfig.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/iceConfig.js#L31-L63) | `getRtcConfiguration()` | 31–63 |
| Backend | [`be/app/Http/Controllers/SinhVienKiemTraController.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Http/Controllers/SinhVienKiemTraController.php#L440-L447) | `show()`, `startExam()`, `examViolationState()` | 440–447, 624–627, 1353–1360 |
| Backend | [`be/app/Http/Controllers/GiangVienApiController.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Http/Controllers/GiangVienApiController.php#L1133-L1275) | `chiTietPhien()` | 1133–1275 |
| Backend | [`be/app/Http/Controllers/WebRtcSignalController.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Http/Controllers/WebRtcSignalController.php#L21-L180) | `signal()`, `validateSignalPayload()` | 21–180 |
| Backend | [`be/app/Http/Controllers/WebRtcIceConfigController.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Http/Controllers/WebRtcIceConfigController.php#L10-L42) | `__invoke()` | 10–42 |
| Backend | [`be/app/Providers/AppServiceProvider.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Providers/AppServiceProvider.php#L54-L61) | `RateLimiter::for('ice-config' / 'webrtc-signal')` | 54–61 |
| Backend | [`be/routes/channels.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/routes/channels.php#L14-L61) | `exam-monitor.{phienId}.student.{sinhVienId}` | 14–61 |

---

## 3. Luồng hoạt động hiện tại (End-to-End)

```text
[Sinh viên mở bài thi]
  └─ loadExam() -> GET /trang-thai & GET /bai-kiem-tra/{id}
  └─ GiamSatCamera.startCamera()
       ├─ getUserMedia() -> emit('stream-ready') [officialExamActive=false nên CHƯA init WebRTC]
       └─ Load WASM + FaceDetector + ObjectDetector -> emit('camera-state', true)
  └─ Vào Fullscreen -> beginExamWhenReady() -> POST /bat-dau
       ├─ [LỖI] startExam() query trang_thai='DANG_DIEN_RA' & thiếu lop_hoc_id -> phienGiamSat có thể null
       └─ officialExamActive = true
            ├─ Nếu có phienGiamSatId -> studentSender.init() -> subscribe Reverb -> POST camera_ready
            └─ Nếu thiếu phienGiamSatId -> poll GET /trang-thai mỗi 5s (hoặc đánh thức sớm khi có cảnh báo)

[Giảng viên mở trang giám sát]
  └─ fetchSessionDetail() (lặp mỗi 15s) + watchSessionAlerts() cho toàn lớp
  └─ Chỉ render 9 <StudentCamera> ở trang hiện tại
       └─ StudentCamera.onMounted() -> teacherReceiver.watchStudent()
            ├─ onSubscribed / nhận camera_ready -> gửi request_offer (restart=false), retry 4s × 3 (12s)
            ├─ Sinh viên tạo Offer -> TeacherReceiver.handleOffer() [seenOfferChecksums chặn Offer trùng]
            ├─ Hai phía bắn từng ICE candidate qua HTTP POST /webrtc/signal (dễ đụng limit 180/phút)
            └─ StudentCamera đợi peerConnected && !track.muted trong 10s -> quá 10s gọi clearRemoteStream()
```

---

## 4. Vì sao camera có thể CHỈ xuất hiện sau khi có cảnh báo vi phạm?

Có **3 cơ chế cụ thể** giải thích hiện tượng này:

1. **Trên giao diện Giảng viên (lớp > 9 sinh viên):**
   - Sinh viên ở trang 2+ hoàn toàn chưa được mount `<StudentCamera>` nên `watchStudent()` chưa từng chạy.
   - Khi sinh viên có cảnh báo (rời tab / phát hiện điện thoại / camera), `watchSessionAlerts()` hoặc polling 15s làm tăng bộ đếm vi phạm, khiến `filteredStudents` đẩy sinh viên lên nhóm ưu tiên đầu (trang 1). Ngay khoảnh khắc đó `<StudentCamera>` mới mount và khởi tạo WebRTC.
2. **Trên giao diện Sinh viên (khi `phienGiamSatId` chưa có lúc `/bat-dau`):**
   - Do lỗi `'DANG_DIEN_RA'` / thiếu `lop_hoc_id` ở `startExam()` hoặc GV mở phiên sau khi SV vào trang, lúc thi SV có thể bị thiếu `phienGiamSatId`.
   - Khi SV nhận cảnh báo camera/điện thoại (`handleCameraWarning`, dòng 657) hoặc rời tab rồi quay lại (`handleVisibilityChange`, dòng 1430), app gọi `resumeMonitoring()` → gọi ngay `fetchViolationState()` (`GET /trang-thai`, hàm query đúng `'dang_dien_ra'` và `lop_hoc_id`) → cập nhật `phienGiamSatId` và kích hoạt `initWebRtcIfReady()` (dòng 1250) ngay lập tức.
3. **Trùng pha phục hồi (recovery) với thời điểm xảy ra cảnh báo (lớp <= 9 sinh viên):**
   - Khi thương lượng ban đầu bị drop do `seenOfferChecksums` hoặc bị timeout 10s của `StudentCamera.vue` xóa `srcObject`, WebRTC chỉ thực sự khởi động lại khi `scheduleConnectionRecovery` / `scheduleRecovery` ép `restart = true` (mất ~12–20 giây), thường trùng với thời điểm SV thao tác hoặc phát sinh cảnh báo.

---

## 5. Phân biệt lỗi Signaling, WebRTC, UI State và Mạng

- **Lỗi Signaling:**
  - Query `'DANG_DIEN_RA'` + thiếu `lop_hoc_id` trong `SinhVienKiemTraController::startExam()`.
  - `seenOfferChecksums` chặn Offer gửi lại khi `restart = false`.
  - `stopWatching()` không gỡ listener `.webrtc.signal` khiến 1 event xử lý nhiều lần.
  - Gửi từng ICE candidate riêng lẻ qua HTTP POST gây quá tải / HTTP 429 (`180 req/phút/user`).
- **Lỗi WebRTC (PeerConnection & Media):**
  - Khởi tạo WebRTC phải chờ sau MediaPipe WASM/TFLite + `/bat-dau`.
  - `createAndSendOffer(false)` không dùng `iceRestart` khi PeerConnection cũ bị kẹt.
- **Lỗi UI State (Vue):**
  - Timeout 10s của `StudentCamera.vue` ngắn hơn vòng retry 12s của `TeacherReceiver` và tự gọi `clearRemoteStream()` xóa `srcObject`.
  - Điều kiện `!track.muted` kết hợp `<video>` bị `display: none` dễ giữ card ở trạng thái `connecting` tới khi hết 10s.
  - Phân trang 9 ô gắn vòng đời WebRTC vào `onMounted`/`onBeforeUnmount` kèm sort theo vi phạm.
  - Modal Zoom lưu `stream` tĩnh, không tự cập nhật nếu stream reconnect.
- **Lỗi Mạng / Hạ tầng:**
  - `turnConfigured = false` (chỉ có Google STUN) → tắc qua Symmetric NAT / firewall.
  - Thiếu tự phục hồi danh sách `waiting`/`disconnected` khi Reverb WebSocket vừa kết nối lại.

---

## 6. Đề xuất giải pháp xử lý triệt để

1. **Backend (`SinhVienKiemTraController.php`):**
   - Thống nhất helper `activeMonitoringSession(int $baiTapId, int $lopHocId)` cho `show()`, `startExam()` và `examViolationState()`, dùng `'dang_dien_ra'` (chữ thường), `(bai_tap_id = ? OR lop_hoc_id = ?)` và `orderByDesc('id')`.
2. **Backend & Frontend ICE Candidate Batching (`WebRtcSignalController.php`, `AppServiceProvider.php`, `studentSender.js`, `teacherReceiver.js`):**
   - Hỗ trợ loại tín hiệu `'candidates'` nhận mảng tối đa 32 ICE candidates với cùng rule validate chặt chẽ; gom candidate trong `50–80ms` ở cả 2 đầu trước khi gửi (fallback gửi ngay khi `iceGatheringState === 'complete'` hoặc khi hàng đợi đầy), giữ tương thích ngược `'candidate'`.
   - Tăng ngưỡng `RateLimiter::for('webrtc-signal')` cho user (vd: 600/phút) vẫn giữ bảo vệ spam theo IP/user, và xử lý backoff nhẹ nếu gặp 429 thay vì nuốt lỗi.
3. **Khắc phục Deadlock & Leak trên `TeacherReceiver` và `StudentSender`:**
   - Khi `TeacherReceiver` retry (`retryCount >= 1`), sau `camera_ready` khi đã có PC cũ, hoặc trong `scheduleConnectionRecovery` / `retryStudent`, luôn yêu cầu `restart: true` (tạo ICE ufrag/pwd mới / `iceRestart`).
   - Trong `TeacherReceiver.handleOffer()`: xóa hoặc chỉ chặn checksum trùng khi `conn.pc` hiện tại đang xử lý chính xác Offer đó (chưa đóng/chưa `failed`/`disconnected`); khi `sendRequestOfferWithRetry(..., true)` hoặc `closePeerConnection()`, reset `seenOfferChecksums` / `lastOfferChecksum`.
   - Trong `TeacherReceiver.watchStudent()` & `stopWatching()`: lưu handler `.webrtc.signal` vào `conn.signalHandler` và luôn gọi `conn.channel.stopListening('.webrtc.signal', conn.signalHandler)` trước `releaseChannel()`, không làm ảnh hưởng subscription của `watchSessionAlerts()`.
   - Gắn hook Reverb `connected` event để tự động yêu cầu kết nối lại cho các ô đang `waiting`/`disconnected` khi WebSocket vừa hồi phục.
4. **Cải thiện khởi tạo WebRTC phía Sinh viên (`LamBaiKiemTra/index.vue`, `GiamSatCamera.vue`):**
   - Cho phép tách phần kết nối WebRTC khỏi thời gian chờ tải MediaPipe AI: ngay khi `stream-ready` có track `live` và đã có `phienGiamSatId` (khi vào pha làm bài hoặc đang chuẩn bị thi hợp lệ với `requiresCamera === true`), ưu tiên chuẩn bị kênh/stream không phụ thuộc vào `resumeMonitoring()`.
   - Nếu lúc `POST /bat-dau` vẫn chưa có `phienGiamSatId` (ví dụ GV mở phiên sau), giữ `sessionBootstrap` hoạt động độc lập (và cập nhật mỗi 3–5s tới khi có phiên).
5. **Chuẩn hóa UI State & Timeout phía Giảng viên (`StudentCamera.vue`, `GiamSatThi/index.vue`):**
   - Nâng `connectingTimer` ở `StudentCamera.vue` lên `18000ms` (hoặc đồng bộ theo sự kiện `disconnected`/`failed` từ `TeacherReceiver`) và **không xóa `srcObject`** giữa lúc đang thương lượng.
   - Gắn `videoRef.srcObject` ngay khi `ontrack`, dùng CSS `opacity: 0; pointer-events: none` thay cho `display: none` để trình duyệt decode frame đầu tiên ngay lập tức, đồng thời chuyển trạng thái `connected` khi `peerConnected && hasLiveVideo` (kèm lắng nghe `loadeddata`/`playing` không chỉ dựa vào `unmute`).
   - Ổn định danh sách camera: tách riêng tùy chọn sắp xếp hoặc không tự động đẩy người trang 2 lên trang 1 đột ngột khi đang xem (hoặc hiển thị thông báo có vi phạm + nút chuyển/lọc, và giữ `watchStudent()` không phụ thuộc vào thứ tự sort nhảy liên tục), đồng thời đồng bộ reactive stream cho Modal Zoom.
6. **Cấu hình TURN server trên môi trường deploy (hướng dẫn cấu hình `.env` / Render):**
   - Bổ sung `WEBRTC_TURN_URLS`, `WEBRTC_TURN_SHARED_SECRET`, `WEBRTC_TURN_TTL_MINUTES` trên Render để `turnConfigured === true`, đảm bảo xuyên Symmetric NAT / firewall.

---

## 7. Danh sách file dự kiến cần sửa

1. `be/app/Http/Controllers/SinhVienKiemTraController.php`
2. `be/app/Http/Controllers/WebRtcSignalController.php`
3. `be/app/Providers/AppServiceProvider.php`
4. `fe/src/services/webrtc/studentSender.js`
5. `fe/src/services/webrtc/teacherReceiver.js`
6. `fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue`
7. `fe/src/components/GiangVien/GiamSatThi/index.vue`
8. `fe/src/components/SinhVien/LamBaiKiemTra/index.vue` & `fe/src/components/SinhVien/LamBaiKiemTra/GiamSatCamera.vue` (nếu cần đồng bộ `stream-ready`)
9. Bổ sung unit/feature tests trong `be/tests/Feature/` và `fe/tests/`

---

## 8. Rủi ro ảnh hưởng các chức năng khác

- **Chế độ `LAB_NO_CAMERA` và `HYBRID_PC_LAPTOP`:** Phải giữ chặt điều kiện `requiresCamera` trước khi gọi `studentSender.init()` hoặc gửi `/webrtc/signal`, tránh lỗi HTTP 409 cho SV thi bằng PC phòng máy.
- **Nhận cảnh báo realtime & chụp ảnh bằng chứng AI:** Việc tách luồng WebRTC sớm không được làm dừng hoặc chiếm độc quyền `MediaStream` đang cấp cho `FaceDetector` / `ObjectDetector`.
- **Chia sẻ Private Channel trên `TeacherReceiver`:** Khi gỡ listener `.webrtc.signal` trong `stopWatching()`, tuyệt đối giữ nguyên các listener `.exam.violation` và `.exam.protection-alert` của `watchSessionAlerts()`.
- **Thao tác giảng viên khi lớp đông:** Nếu bỏ tự động đẩy SV vi phạm lên trang 1, GV vẫn có thể thấy ngay cảnh báo ở panel phải và dùng bộ lọc `"Có vi phạm"` để xem trực tiếp những SV đó.

---

## 9. Kế hoạch kiểm thử sau khi sửa

1. **Automated Tests:**
   - Backend (`php artisan test`): chạy toàn bộ test suite hiện tại + bổ sung test cho `startExam()` trả về `phienGiamSat` với `'dang_dien_ra'` (cả session gắn `bai_tap_id` và session theo `lop_hoc_id`), và test cho signaling type `'candidates'` batching + validation.
   - Frontend (`npm run test:unit` & `npm run build`): chạy test hiện có + bổ sung unit test cho `TeacherReceiver` (`seenOfferChecksums` không chặn restart, `stopWatching()` gỡ listener không ảnh hưởng `watchSessionAlerts`) và `StudentSender` (batch ICE candidates, `forceRestart`).
2. **Manual / E2E Test (không vi phạm & có vi phạm):**
   - Test SV thi online bình thường (không rời tab, không điện thoại): cam lên dưới 3–5 giây sau khi bắt đầu thi, không phụ thuộc cảnh báo.
   - Test cả 2 thứ tự: GV mở trước SV và SV vào trước GV.
   - Test lớp > 9 SV: chuyển qua lại trang 1 ↔ trang 2 nhiều lần, kiểm tra Network không bị nhân đôi signaling request.
   - Test `LAB_NO_CAMERA` và `HYBRID_PC_LAPTOP`: không phát sinh request WebRTC cho `LAB_PC`.
   - Test phóng to modal khi stream reconnect.

---

## 10. Đề xuất cách đo độ trễ từ `camera_ready` đến frame đầu tiên phía Giảng viên

Sử dụng cơ chế đo theo mốc thời gian (chỉ log ở `DEV` hoặc bật cờ debug, không ghi SDP/token):

1. `T0` (**Stream Ready**): Thời điểm `getUserMedia` resolve và có track `live` tại `GiamSatCamera.vue`.
2. `T1` (**Sender Init**): Thời điểm `studentSender.init()` được gọi ở `LamBaiKiemTra/index.vue`.
3. `T2` (**Camera Ready Sent**): Thời điểm SV gửi `POST /webrtc/signal` (`type: 'camera_ready'`).
4. `T3` (**Camera Ready Received & Request Offer Sent**): Thời điểm `TeacherReceiver` nhận `camera_ready` qua Reverb và gửi `request_offer`.
5. `T4` (**Offer / Answer Done**): Thời điểm `TeacherReceiver` gửi xong `answer`.
6. `T5` (**P2P Connected & Track Received**): Thời điểm `pc.connectionState === 'connected'` và `pc.ontrack` đã chạy.
7. `T6` (**First Rendered Video Frame**): Dùng **`videoRef.value.requestVideoFrameCallback()`** (fallback event `playing`/`loadeddata`) trên `StudentCamera.vue` để ghi nhận chính xác frame đầu tiên thực sự hiển thị lên màn hình Giảng viên, kèm đọc `pc.getStats()` (`candidate-pair` loại `host`/`srflx`/`relay` và `inbound-rtp.framesDecoded`).

Các chỉ số theo dõi chính:
- **AI & Pre-exam Gate Delay:** `T1 - T0`
- **Channel Auth & Signal Dispatch Delay:** `T3 - T1`
- **SDP Offer/Answer Negotiation:** `T4 - T3`
- **ICE + DTLS Connect Time:** `T5 - T4`
- **First-Frame Decode & UI Reveal:** `T6 - T5`
- **Tổng độ trễ từ `camera_ready` đến frame đầu tiên:** `T6 - T2`
