# Báo Cáo Hoàn Thành Phase 1: Sửa Lỗi Kết Nối Camera WebRTC Realtime (Smart Classroom Monitor)

> **Phạm vi thực hiện:** Chỉ xử lý **RC-1, RC-3, RC-4, RC-5** theo tài liệu Audit [`AUDIT_WEBRTC_CAMERA_DELAY.md`](file:///D:/Capstone/Smart-Classroom-Monitor/AUDIT_WEBRTC_CAMERA_DELAY.md). Không tự ý chuyển sang Phase 2–4, không thay đổi `.env` gốc, database thật hay Git history.

---

## 1. Root cause thực tế đã xử lý

1. **RC-1 (`be/app/Http/Controllers/SinhVienKiemTraController.php`):**
   - `startExam()` trước đây truy vấn `where('trang_thai', 'DANG_DIEN_RA')` (chữ hoa) và thiếu fallback sang phiên cấp lớp, dẫn đến `phienGiamSat: null` trên collation phân biệt hoa/thường hoặc khi mở phiên giám sát theo lớp.
   - `show()` và `examViolationState()` trước đây dùng `orWhere('lop_hoc_id', $assignment->lop_hoc_id)` không giới hạn `whereNull('bai_tap_id')`, có nguy cơ trả về nhầm phiên đang diễn ra của **bài thi khác** trong cùng lớp.
2. **RC-3 (`fe/src/services/webrtc/studentSender.js`, `fe/src/services/webrtc/teacherReceiver.js`):**
   - `TeacherReceiver.handleOffer()` dùng `seenOfferChecksums` bỏ qua mọi Offer có cùng SDP checksum ngay cả khi kết nối trước đã lỗi hoặc Answer bị thất lạc trên đường truyền.
   - Khi Giảng viên tải lại trang (`F5`) trong lúc Sinh viên còn giữ `connectionState === 'connected'` với tab cũ, `StudentSender` nhận `request_offer` (`restart = false`) trước đây lại gửi nguyên Offer cũ thay vì tạo PeerConnection mới.
   - Retry mỗi 4s chưa phân biệt trường hợp ICE đang checking bình thường với trường hợp signaling bị treo, đồng thời thiếu cơ chế tự động khôi phục khi WebSocket (Reverb/Pusher) reconnect.
3. **RC-4 (`fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue`):**
   - Timeout UI cứng `10s` ngắn hơn chu kỳ retry `12s` của `TeacherReceiver`, khi hết giờ lại gọi `clearRemoteStream()` xóa `video.srcObject` ngay trong lúc PeerConnection đang thương lượng hoặc vừa kết nối nhưng frame đầu tới chậm.
   - Thẻ `<video>` dùng `display: none` trước lúc `connected`, thiếu kiểm tra tổng hợp `loadeddata`, `playing`, `requestVideoFrameCallback`, track `mute`/`unmute`, `connectionState`, và chưa tách riêng trạng thái đang phục hồi (`recovering`) với mất kết nối thực sự (`disconnected`/`failed`).
4. **RC-5 (`fe/src/services/webrtc/teacherReceiver.js`):**
   - `stopWatching()` không gỡ listener `.webrtc.signal` (và wrapper callbacks `subscribed`/`error`) khi kênh `exam-monitor.{phienId}.student.{sinhVienId}` vẫn còn ref-count giữ bởi `watchSessionAlerts()`, gây rò rỉ và nhân bản listener khi chuyển trang / lọc / unmount.

---

## 2. Danh sách file đã sửa và tạo mới

### File đã sửa
1. [`be/app/Http/Controllers/SinhVienKiemTraController.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Http/Controllers/SinhVienKiemTraController.php)
2. [`fe/src/services/webrtc/studentSender.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSender.js)
3. [`fe/src/services/webrtc/teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js)
4. [`fe/src/services/webrtc/sdpDiagnostics.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/sdpDiagnostics.js)
5. [`fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue)
6. [`fe/src/components/GiangVien/GiamSatThi/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue)
7. [`fe/src/components/SinhVien/LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue)

### File mới phục vụ tách lõi có thể test cô lập, đo độ trễ và kiểm thử tự động
1. [`fe/src/services/webrtc/studentSenderCore.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSenderCore.js)
2. [`fe/src/services/webrtc/teacherReceiverCore.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiverCore.js)
3. [`fe/src/services/webrtc/cameraUiState.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/cameraUiState.js)
4. [`fe/src/services/webrtc/latencyMetrics.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/latencyMetrics.js)
5. [`be/tests/Feature/WebRtcMonitoringSessionResolutionTest.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/tests/Feature/WebRtcMonitoringSessionResolutionTest.php)
6. [`fe/tests/webrtc-phase1.test.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/tests/webrtc-phase1.test.js)

*(Tuyệt đối giữ nguyên: `.env`, `AppServiceProvider.php`, `WebRtcSignalController.php`, database migrations/seed, AI models, phân trang 9 camera, sắp xếp ưu tiên vi phạm và toàn bộ điều kiện `cameraReady` / bảo vệ thi.)*

---

## 3. Nội dung thay đổi của từng file

- [`SinhVienKiemTraController.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/app/Http/Controllers/SinhVienKiemTraController.php#L371-L396): Thêm helper `activeMonitoringSession(int $baiTapId, int $lopHocId)` truy vấn `trang_thai = 'dang_dien_ra'` và `lop_hoc_id = $lopHocId`, ưu tiên phiên gắn đúng `bai_tap_id`, chỉ fallback sang `bai_tap_id IS NULL`; dùng thống nhất ở `show()`, `startExam()` (bao gồm kiểm tra `DEVICE_LAB_PC`) và `examViolationState()`.
- [`studentSenderCore.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSenderCore.js) & [`studentSender.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/studentSender.js): Tuần tự hóa tạo Offer bằng `offerQueue` + `sessionGeneration` để chống race condition và không tạo trùng PeerConnection; giữ kết nối đang checking ICE trong ngưỡng `STABLE_ICE_CHECK_GRACE_MS` (4s), nhưng dựng lại PeerConnection mới nếu Offer treo quá `1500ms` hoặc khi GV gửi `request_offer` lúc SV vẫn `connected` với tab cũ; gắn `bindWsReconnectListeners()` tự gửi lại `camera_ready` khi WebSocket reconnect và gỡ sạch khi `unsubscribeChannel()`.
- [`teacherReceiverCore.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiverCore.js) & [`teacherReceiver.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/teacherReceiver.js):
  - Quản lý `subscribedCallbacks` và `errorCallbacks` theo ref-count trong `channelRefs`, lưu `signalHandler` theo từng `conn` và gọi `stopListening('.webrtc.signal', conn.signalHandler)` trong `stopWatching()`, không ảnh hưởng `.exam.violation` và `.exam.protection-alert` của `watchSessionAlerts()`.
  - Reset `seenOfferChecksums` khi đóng/restart PC, chỉ dedupe Offer trùng trong cửa sổ bảo vệ `1500ms` khi PC còn sống hoặc đã `connected`; tách `negotiationTimer` (`8000ms`) khi ICE đang checking bình thường; phát state `'recovering'` khi đang phục hồi và `'disconnected'`/`'failed'` khi hết số lần thử; tự động gửi `request_offer` (`restart: true`) khi WebSocket reconnect.
- [`sdpDiagnostics.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/sdpDiagnostics.js#L85-L89): Dùng `import.meta.env?.DEV` trong `logSdpDiagnostics` để chạy an toàn ngoài Vite bundler.
- [`cameraUiState.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/cameraUiState.js) & [`StudentCamera.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue): Đồng bộ timeout UI lên `20s` (kết nối) và `18s` (phục hồi); không xóa `video.srcObject` khi đang thương lượng hoặc phục hồi; chuyển `<video>` sang `opacity: 0` thay `display: none` khi chưa live để giải mã frame sớm; kết hợp kiểm tra `connectionState`, track `live`/`mute`/`unmute`, `loadeddata`, `playing` và `requestVideoFrameCallback` để chỉ hiển thị `TRỰC TIẾP` khi có bằng chứng video thực sự hoạt động; thêm hiển thị `Đang phục hồi kết nối...` mà vẫn giữ nguyên thiết kế card hiện tại.
- [`GiamSatThi/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue#L311-L364): Đưa `'recovering'` vào `connectingCount` và bộ lọc `Đang kết nối`.
- [`latencyMetrics.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/latencyMetrics.js) & [`LamBaiKiemTra/index.vue`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/components/SinhVien/LamBaiKiemTra/index.vue#L434-L436): Ghi nhận 8 mốc timestamp hiệu năng an toàn (không chứa token, SDP hay dữ liệu hình ảnh).

---

## 4. Luồng WebRTC trước và sau khi sửa

```text
[TRƯỚC KHI SỬA]
  startExam() -> query 'DANG_DIEN_RA' -> phienGiamSat có thể null -> kẹt chờ poll hoặc alert đánh thức
  request_offer (restart=false) -> SV gửi SDP cũ -> GV seenOfferChecksums drop âm thầm -> timeout 10s xóa srcObject
  stopWatching() -> giữ lại listener .webrtc.signal trên channel dùng chung với alert -> nhân bản listener

[SAU KHI SỬA (PHASE 1)]
  show() / startExam() / examViolationState() -> activeMonitoringSession() trả đúng phiên bài thi hoặc phiên cấp lớp hợp lệ
  SV & GV -> serialize Offer/Answer, reset dedupe đúng vòng đời PC, không cắt ngang ICE đang checking, tự hồi phục khi WS reconnect
  stopWatching() -> gỡ đúng listener .webrtc.signal và callbacks đã đăng ký, giữ nguyên cảnh báo vi phạm & bảo vệ
  StudentCamera.vue -> giữ srcObject khi đang connecting/recovering, timeout 20s/18s đồng bộ retry, chỉ lên TRỰC TIẾP khi có video playback thực
```

---

## 5. Kết quả kiểm thử (PASS / FAIL / BLOCKED)

Môi trường kiểm thử cô lập: Backend sử dụng `sqlite :memory:` theo [`be/phpunit.xml`](file:///D:/Capstone/Smart-Classroom-Monitor/be/phpunit.xml) (không có `bootstrap/cache/config.php`); Frontend chạy `node --test` và `vite build`. Trên máy hiện tại các cổng dịch vụ `8000`, `8080`, `5173` chưa chạy và `.env` gốc đang đặt `BROADCAST_CONNECTION=log` (không được sửa theo ràng buộc).

| Test case / Nhóm | Kết quả | Chi tiết xác minh |
| :--- | :--- | :--- |
| **TC-13, TC-14, TC-15** (`activeMonitoringSession`) | **PASS** | Chạy qua [`WebRtcMonitoringSessionResolutionTest.php`](file:///D:/Capstone/Smart-Classroom-Monitor/be/tests/Feature/WebRtcMonitoringSessionResolutionTest.php): ưu tiên phiên bài thi, fallback phiên cấp lớp hợp lệ (`bai_tap_id = null`), không lấy nhầm phiên bài thi khác. |
| **TC-11, TC-12, TC-16** (Modes & Security/Identity) | **PASS** | Chạy `ExamModeTest`, `WebRtcSignalSecurityTest`, `WebRtcStudentIdentityTest`, `WebRtcIceConfigTest`: **30 passed (298 assertions)** trong lượt chạy hồi quy cuối. |
| **TC-01, TC-02, TC-03, TC-08, TC-10** (Luồng handshake không cần cảnh báo, 2 thứ tự, nhiều SV, nộp bài) | **PASS (Mock/Unit)** / **BLOCKED (Browser+Cam thật)** | **PASS** ở mức state-machine/signaling tích hợp (`StudentSenderCore` ↔ `TeacherReceiverCore` trên Fake Echo/API/PC) trong [`webrtc-phase1.test.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/tests/webrtc-phase1.test.js). **BLOCKED** chạy trình duyệt thật vì thiếu server Reverb đang bật và thiết bị webcam thật. |
| **TC-04, TC-05, TC-06, TC-07, TC-09** (Cảnh báo, F5, WS reconnect, chuyển trang không leak, UI states) | **PASS (Unit/State)** / **BLOCKED (Browser+Cam thật)** | **PASS** ở mức unit test ([`webrtc-phase1.test.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/tests/webrtc-phase1.test.js) — **24 passed / 24** toàn bộ FE suite): chứng minh giữ nguyên cảnh báo vi phạm & protection alert, tạo PC mới khi GV F5, auto-recover khi WS reconnect, 0 leak `.webrtc.signal`, và `resolveCameraUiStatus`. **BLOCKED** ở mức trình duyệt thật/Reverb live. |
| **Vite Production Build** | **PASS** | `npm run build` tại `D:\Capstone 1\Smart-Classroom-Monitor\fe`: biến dịch `190 modules` thành công trong `3.49s`. |

---

## 6. Độ trễ trước và sau

- **Trạng thái đo thực tế (`LAN / Live Browser`):** **BLOCKED** — chưa đo được trên mạng/trình duyệt thật vì chưa có Reverb live + 2 phiên trình duyệt có webcam trong môi trường hiện tại; do đó chưa tuyên bố đạt mục tiêu `1–3 giây` cho tới khi đo thực tế.
- **Hạ tầng đo đã tích hợp sẵn:** Ghi 8 mốc (`camera_stream_ready`, `student_sender_init`, `camera_ready_sent`, `camera_ready_received`, `offer_answer_completed`, `peer_connection_connected`, `remote_track_received`, `first_video_frame_rendered` dùng `requestVideoFrameCallback`) vào `window.__WEBRTC_LATENCY_METRICS__` và log dev an toàn qua [`latencyMetrics.js`](file:///D:/Capstone/Smart-Classroom-Monitor/fe/src/services/webrtc/latencyMetrics.js).

---

## 7. Các chức năng đã kiểm tra hồi quy

- **Backend full suite (`php artisan test`, `sqlite :memory:`):** **107 passed (971 assertions)** (chạy sau khi sửa toàn bộ BE); lượt chạy lại cuối cùng cho nhóm thi/giám sát/WebRTC/bảo vệ: **30 passed (298 assertions)**.
- **Frontend unit tests (`npm run test:unit`):** **24 passed, 0 failed** (bao gồm `exam-draft`, `exam-mode`, `phone-detection-confirmation`, `sdpDiagnostics`, `vite-proxy`, `webrtc-session-bootstrap`, `webrtc-phase1`).
- **Frontend build (`npm run build`):** Thành công `190 modules` trong `3.49s`.

---

## 8. Rủi ro hoặc vấn đề còn tồn tại (ngoài Phase 1)

- **RC-2 (Phân trang 9 ô ở Giảng viên):** Vẫn giữ nguyên phân trang 9 ô và ưu tiên SV vi phạm theo giới hạn Phase 1; SV từ vị trí 10+ chỉ mount `<StudentCamera>` khi xem trang tương ứng hoặc được đẩy lên trang 1.
- **RC-6 / RC-7:** Độ trễ tải MediaPipe model trước `cameraReady`, việc chưa cấu hình TURN server ngoài NAT phức tạp (`turnConfigured = false`) và gửi từng ICE candidate đơn lẻ vẫn giữ nguyên để xử lý ở các phase tiếp theo nếu cần.
- **Lưu ý đường dẫn Windows khi build FE:** Do `D:\Capstone\Smart-Classroom-Monitor` là directory junction trỏ tới `D:\Capstone 1\Smart-Classroom-Monitor`, lệnh `vite build` cần chạy tại đường dẫn thực `D:\Capstone 1\Smart-Classroom-Monitor\fe`.

---

## 9. Xác nhận tuân thủ ràng buộc an toàn

- **Không** thực hiện `git commit`, `git push`, `git pull`, `git merge`, `git reset` hoặc `git checkout`.
- **Không** chỉnh sửa `.env` gốc, **không** chạy migration hoặc thay đổi dữ liệu trên MySQL thật.
- Đã hoàn tất **Phase 1**, không tự động chuyển sang Phase 2–4 và chờ chỉ dẫn tiếp theo của bạn.
