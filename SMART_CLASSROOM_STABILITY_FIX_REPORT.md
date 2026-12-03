# Smart Classroom Monitor — Stability Fix Report (Phase 1)

**Ngày:** 2026-12-03 (Asia/Saigon)  
**Phạm vi:** Phase 1 — Camera Stability, sửa tối thiểu lỗi timeout UI đã xác minh. Phase 2 trở đi chờ phê duyệt.  
**An toàn:** Không deploy, migration, database mutation, dependency install, hay thay đổi Git history.

## 1. Executive Summary

Đã sửa lỗi trạng thái camera trong `StudentCamera.vue`: timeout giao diện 10 giây trước đây tự đặt `disconnected`, xóa `MediaStream` và bỏ trạng thái peer đang kết nối. Giờ hết hạn chỉ đổi nhãn sang `connecting_slow`; stream và PeerConnection được giữ nguyên. Trạng thái peer terminal `failed`/`closed` mới được coi là `failed` trong callback timeout. Callback WebRTC hiện có vẫn quyết định các trạng thái kết nối thực tế.

Màn hình giám sát tính `connecting_slow` vào số lượng và bộ lọc “Đang kết nối”, không coi nó là offline. Timer nút retry được dọn khi component unmount.

**Kiểm chứng:** regression unit test mới PASS (2/2); Vue template compile PASS cho hai component; `git diff --check` PASS. Existing selective-webcam suite BLOCKED bởi Node `v22.14.0` không export `node:module.registerHooks`. Chưa chạy browser/WebRTC thật, camera, cross-network, load test hoặc `getStats()`; không tuyên bố connection success rate hay năng lực tải.

## 2. Baseline và Git

- HEAD ban đầu: `8a26820a09fce57ea01a2e18649f602b7e0ea82b`.
- Working tree ban đầu: chỉ có báo cáo kiến trúc mới chưa tracked; không có tracked source diff. Diff bỏ qua khác biệt cuối dòng trống.
- Backup trước khi sửa tại `C:\Users\Nam\AppData\Local\Temp\SmartClassroomStabilityPhase1_20261203`:
  - `StudentCamera.vue` SHA-256 `43B15F870AB11EFCE11945A4FC92C87FBF6CC19452EE13F7A732CF993488C44C`.
  - `selective-webcam.test.js` SHA-256 `EE92692F1B0D4F785CCD3DE41CCBEA12E9CE925C1B72280E109D44049F77168C`.
  - `GiamSatThi-index.vue` SHA-256 `D7C39B914180EF604A16570AF7A4153E4913A13080E82FC263AE3CE2DE54C817`.
- Không normalize line endings hoặc ghi đè thay đổi có sẵn.

## 3. Root cause đã xác minh

| Vấn đề | Evidence / root cause | Fix | Kiểm chứng | Risk / trạng thái |
|---|---|---|---|---|
| Kết nối chậm bị báo mất sai | `StudentCamera.vue` timeout 10 giây gọi `clearRemoteStream()`, đặt `peerConnected=false`, rồi phát `disconnected` mà không kiểm tra `RTCPeerConnection.connectionState`. | Timeout chuyển `connecting_slow`; không xóa stream, không đóng peer, không phát disconnected. Helper chỉ trả `failed` với peer `failed`/`closed`. | Unit test helper 2/2 PASS; SFC compile PASS. | FIXED theo logic UI; chưa xác nhận bằng browser/camera thật. |
| Trạng thái chậm không được tổng hợp | Màn hình cha chỉ đếm/lọc `connecting`; thêm trạng thái riêng sẽ bị bỏ khỏi nhóm đang kết nối. | Bộ đếm và filter `connecting` nhận `connecting_slow`; offline không tính trạng thái này. | SFC compile PASS; source diff review. | FIXED theo source; chưa browser E2E. |
| Retry timer tồn tại qua unmount | Timer 2 giây trong `handleRetry()` không được lưu để lifecycle cleanup. | Giữ timer id và clear khi unmount. | Source review và SFC compile PASS. | FIXED theo lifecycle; chưa mount/unmount browser test. |

## 4. Camera Stability Fix

- UI giữ các trạng thái hiện có (`not_started`, `waiting`, `camera_stopped`, `connected`, `disconnected`, `failed`) và thêm `connecting_slow` cho trường hợp timeout UI trong khi WebRTC chưa báo thất bại.
- Sau 10 giây, tile hiển thị “Kết nối camera đang chậm…” và giữ stream/peer. Không kéo dài timer, tự retry, hoặc đổi retry policy/signaling.
- Nếu peer state là `failed`/`closed` khi timer chạy, UI hiển thị `failed`. Callback WebRTC sau đó vẫn có thể cập nhật trạng thái theo kết quả thật.
- Không đổi `ontrack`, attach `srcObject`, video playback, eligibility, attempt/camera-ready, `phienId`, `sinhVienId`, trạng thái nộp/khóa, hoặc pagination.

| Tình huống | Trước | Sau |
|---|---|---|
| Peer `checking` sau 10 giây | UI `disconnected`; stream bị xóa | UI `connecting_slow`; giữ stream/peer |
| Peer `failed`/`closed` khi timeout | Timeout đoán disconnected | UI `failed` theo trạng thái terminal |
| Peer `disconnected` đang phục hồi | Timeout có thể xóa stream | Timeout không tự kết thúc; callback/recovery hiện có quyết định |
| Tile unmount khi retry đang chờ | Retry button timer chưa cleanup | Timer được clear khi unmount |

## 5. Selective Webcam Regression Test

- Không đổi `watchStudent`, `watchSessionAlerts`, page size 9, subscribe, `request_offer`, hoặc peer lifecycle; không khôi phục load camera toàn lớp.
- Existing `fe/tests/selective-webcam.test.js` BLOCKED: Node `v22.14.0` không export `registerHooks` được import từ `node:module`. Không cài Node hoặc sửa test harness.
- Assertion suite cũ về zero peer trước camera-ready, chỉ kết nối sinh viên bật camera, page switch và listener cleanup vì thế chưa chạy được lượt này. Các module đó không bị sửa.

## 6. AI Performance

**NOT TESTED — chờ Phase 2.** Không đổi MediaPipe, model, threshold, tần suất, quyền camera hoặc quy định giám sát. AI initialization failure/camera cleanup chưa được xử lý trong Phase 1.

## 7. Backend Performance

**NOT MEASURED — chờ Phase 3.** Không gửi API traffic; không sửa Laravel, Reverb, rate limit, signaling hoặc Docker.

## 8. Database Query Optimization

**NOT MEASURED — chờ Phase 3.** Không đo `chiTietPhien()` query count, rows, execution time, PHP time, memory, response size hoặc query plan. Không thay schema/index và không kết nối database.

## 9. Frontend Rendering Performance

**NOT MEASURED — chờ Phase 4.** Chỉ thêm trạng thái UI chậm và đưa nó vào số đếm/filter. Không đổi page size 9, reactivity, polling, hoặc render video.

## 10. WebRTC Diagnostics

**BLOCKED / NOT MEASURED.** Không có browser đang chạy cùng phiên giám sát, camera thật hoặc hai peer để thu `getStats()`. Không thu SDP, candidate pair, IP, token, TURN credential, FPS, bytes, jitter, packet loss hoặc freeze metrics. Không thêm production telemetry.

## 11. Reverb Diagnostics

**NOT MEASURED.** Không kết nối Reverb; không có production logs/metrics. Không đổi message size, subscription, rate limit hoặc signaling.

## 12. Danh sách file đã sửa/thêm

- Sửa [StudentCamera.vue](/F:/Smart%20Classroom%20Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue): timeout chậm, giữ stream/peer, cleanup retry timer.
- Sửa [GiamSatThi/index.vue](/F:/Smart%20Classroom%20Monitor/fe/src/components/GiangVien/GiamSatThi/index.vue): đếm/lọc `connecting_slow` như đang kết nối.
- Thêm [connectionTimeout.js](/F:/Smart%20Classroom%20Monitor/fe/src/services/webrtc/connectionTimeout.js): phân loại timeout theo trạng thái peer terminal.
- Thêm [connection-timeout.test.js](/F:/Smart%20Classroom%20Monitor/fe/tests/connection-timeout.test.js): hai regression unit tests.
- Không còn diff ở `selective-webcam.test.js`; backup baseline được giữ nguyên.

## 13. Hiệu năng trước và sau

| Metric | Trước | Sau |
|---|---|---|
| UI timeout | Sau 10 giây kết luận disconnected | Sau 10 giây hiển thị connecting_slow nếu peer chưa terminal |
| PeerConnection/ICE | Không đo | Không đo; không tạo thêm kết nối |
| CPU, RAM, bitrate, frame, API, DB | Không đo | Không đo |
| Camera success / first-frame time | Không đo | Không đo |
| Data integrity | Không có phép đo | Không có thao tác dữ liệu |

## 14. Unit Test

- `node --test tests/connection-timeout.test.js`: **PASS**, 2/2 tests.
- Vue SFC template compile cho `StudentCamera.vue` và monitoring page: **PASS**.
- `git diff --check`: **PASS**.
- Existing selective-webcam suite: **BLOCKED**, Node `v22.14.0` thiếu `registerHooks` export.

## 15. Integration Test

**BLOCKED.** Không có Laravel/Reverb environment cô lập đang chạy; Phase 1 không khởi động server.

## 16. Browser E2E

**BLOCKED.** Không mở browser/Playwright; chưa test lecturer/student reload, permission delay, polling race, simultaneous join, submit/lock hoặc ba exam modes.

## 17. API Load Test

**NOT RUN.** Không gọi API, không chạy k6, không tạo SQLite fixture.

## 18. Real Webcam Test

**BLOCKED.** Không có lượt test webcam thật; không xác nhận video frame hiển thị hay `framesDecoded`.

## 19. Cross-network Test

**BLOCKED.** Không có hai mạng Internet độc lập; không kiểm tra Wi-Fi/cellular/campus firewall/NAT.

## 20. Camera Connection Success Rate

**NOT MEASURED.** Không có sample để tính tỷ lệ kết nối hoặc thời gian nhận frame đầu.

## 21. Khả năng chịu tải đã xác minh

**Chưa có kết luận tải.** Unit test không chứng minh năng lực 1–100 sinh viên hoặc nhiều giảng viên.

## 22. Đánh giá VPS

**Chờ Phase 6 và số liệu đo.** Không khuyến nghị vCPU/RAM/chi phí từ suy đoán; không thuê hoặc cấu hình server.

## 23. Đánh giá TURN

Giữ nguyên STUN/TURN. Không cấu hình TURN; chưa thể quy kết lỗi camera cho TURN khi chưa có candidate/network metrics.

## 24. Đánh giá SFU

Giữ Laravel + Vue + Reverb + WebRTC P2P. Không triển khai hoặc benchmark SFU; cần phê duyệt riêng và số liệu tải trước khi đổi kiến trúc.

## 25. Các vấn đề còn tồn tại

- Chưa xác nhận bằng camera thật rằng tile chỉ lên live khi frame thực sự đến.
- Nếu peer state là `connected` nhưng không có video track/frame, UI hiện sẽ báo `connecting_slow`; diagnostics riêng cần phân biệt media với rendering.
- AI initialization failure/camera cleanup chưa sửa.
- Multi-lecturer, stale `camera_ready`, reconnect, WebSocket readiness và device/network variance chưa tái hiện.
- `chiTietPhien()` query cost chưa đo.
- Database gốc vẫn **KHÔNG THỂ XÁC MINH** như safety audit: DB không thể truy cập và không có baseline/backup. Phase 1 không thử kết nối hoặc sửa DB.

## 26. Test BLOCKED / NOT MEASURED

| Phạm vi | Trạng thái | Lý do |
|---|---|---|
| Existing selective webcam suite | BLOCKED | Node `v22.14.0` không export `registerHooks` |
| Browser E2E / WebRTC | BLOCKED | Không chạy browser/peer |
| Webcam thật / cross-network | BLOCKED | Không có thiết bị và hai mạng độc lập |
| API load / DB performance | NOT RUN | Ngoài Phase 1; chưa có harness được xác minh phù hợp |
| `getStats()` / Reverb metrics | NOT MEASURED | Không có phiên chạy thực/telemetry |

## 27. Các thay đổi cần phê duyệt

Phase 1 hoàn tất theo phạm vi tối thiểu. Đang dừng trước Phase 2 (AI), Phase 3 (backend/database), Phase 4 (rendering), Phase 5 (load/E2E/camera), và Phase 6 (hạ tầng).

## 28. Hướng dẫn kiểm thử thủ công bằng thiết bị thật

1. Dùng staging và dữ liệu test; xác nhận backend/Reverb trỏ DB/storage/session/cache/queue test, không production.
2. Mở trang giảng viên trước; xác nhận sinh viên chưa bật camera không tạo PC/request_offer.
3. Trên thiết bị sinh viên test, bắt đầu lượt thi và cho phép camera; chỉ tile sinh viên đó bắt đầu kết nối.
4. Trong staging, giữ negotiation lâu hơn 10 giây. UI phải hiện `Kết nối camera đang chậm`, không báo offline hoặc xóa stream/đóng peer chỉ do timer.
5. Khi WebRTC báo connected và video track có frame, xác nhận live. Khi peer báo failed hoặc retry policy kết thúc, xác nhận trạng thái phản ánh callback thực.
6. Thử đổi trang, reload từng phía, permission delay, WebSocket reconnect và nộp bài; kiểm tra peer/listener/timer cleanup.
7. Thu `getStats()` chỉ trong phiên test; không ghi SDP, credential, token, IP hoặc ảnh sinh viên vào production log.

## 29. An toàn database và deployment

- Không chạy migration/seed; không sửa schema, `.env`, Docker script, config cache, database hoặc production.
- Rủi ro thứ tự migration/config cache giữ nguyên để đề xuất riêng; không chạy migration để kiểm chứng.
- Không có test write nào được thực hiện.

## 30. Xác nhận thao tác

Không commit, push, pull, merge, reset, deploy, cài dependency hoặc thay đổi database thật. Không sửa phase ngoài Phase 1. Baseline backup được giữ ở đường dẫn mục 2. Tôi dừng tại đây và chờ phê duyệt Phase tiếp theo.
