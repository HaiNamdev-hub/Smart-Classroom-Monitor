# Audit Chuyên Sâu Trên Production: Lỗi Không Hiển Thị Camera WebRTC (Smart Classroom Monitor)

> **Trạng thái hiện tại:** Kiểm tra và phân tích ở chế độ **chỉ đọc (READ-ONLY)** trên môi trường production [`smart-classroom-monitor-sandy.vercel.app`](https://smart-classroom-monitor-sandy.vercel.app) và backend [`smart-classroom-monitor.onrender.com`](https://smart-classroom-monitor.onrender.com). Chưa sửa mã nguồn, `.env`, database hay redeploy.

---

## 1. Kiểm tra phiên bản triển khai trên Production

| Thành phần | Bằng chứng thu được trực tiếp | Kết luận phiên bản |
| :--- | :--- | :--- |
| **Frontend Vercel** (`https://smart-classroom-monitor-sandy.vercel.app`) | - `index.html` nạp bundle `assets/index-wrGBDgCd.js`.<br>- Có chunk `assets/latencyMetrics-DjWXuw00.js`.<br>- `assets/index-D0Nuf55j.js` chứa code Phase 1 (`STUCK_NEGOTIATION`, `performCreateAndSendOffer`, `announceCameraReady`).<br>- `assets/index-D4q4aWzx.js` chứa code Phase 1 (`Đang phục hồi kết nối...`, `requestVideoFrameCallback`, `shouldSkipDuplicateOffer`, `forceAcceptNextOffer`, `turnConfigured`).<br>- Cấu hình build trỏ `VITE_API_BASE_URL` = `https://smart-classroom-monitor.onrender.com`, Reverb host = `smart-classroom-monitor.onrender.com:443`, `forceTLS = true`, key = `wb5jfofeqpobmdzyoz0i`. | **ĐÃ CÓ Phase 1** (commit `3997cde`). |
| **Backend Render** (`https://smart-classroom-monitor.onrender.com`) | - `GET /up` → `HTTP 200` (`nginx/1.30.7`, `PHP/8.2.36`).<br>- `GET /api/webrtc/ice-config`, `POST /api/webrtc/signal`, `POST /api/broadcasting/auth` (khi chưa kèm token) → `HTTP 401 {"message":"Unauthenticated."}`.<br>- `OPTIONS` preflight với `Origin: https://smart-classroom-monitor-sandy.vercel.app` → `HTTP 204`, `access-control-allow-origin: *`.<br>- WebSocket `wss://smart-classroom-monitor.onrender.com/app/wb5jfofeqpobmdzyoz0i?protocol=7&client=js&version=8.4.0&flash=false` → `WS_OPEN` và nhận `pusher:connection_established` (`activity_timeout: 30`).<br>- [`be/Dockerfile`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/Dockerfile#L4) dùng **PostgreSQL (Neon)** (phân biệt chữ hoa/thường). | **Service & Reverb đang chạy**, nhưng endpoint công khai không lộ commit SHA nên **chưa thể xác minh từ ngoài** Render đã redeploy xong commit `3997cde` (`SinhVienKiemTraController::startExam`) hay chưa. |

> **Lưu ý:** Kể cả khi Render chưa redeploy `3997cde`, luồng `GET /bai-kiem-tra/{id}` (`show()`) và `sessionBootstrap` 5s (`GET /trang-thai`) đã query `'dang_dien_ra'` từ trước, đồng thời việc Giảng viên nhận được cảnh báo điện thoại chứng minh cả hai phía đã vào **cùng phiên giám sát đang diễn ra**. Vì vậy, lỗi kẹt *"Đang kết nối"* / *"WebRTC timeout"* **không phải do Vercel thiếu code Phase 1**.

---

## 2. Phân tích WebRTC Signaling trên Production

### Những phần đã được chứng minh đang hoạt động
- **Reverb WebSocket & Channel Auth hoạt động:** Việc Giảng viên nhận được cảnh báo **phát hiện điện thoại** ([`CanhBaoExamEvent`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/app/Events/CanhBaoExamEvent.php#L75)) và **nghi vấn chụp màn hình** ([`ExamProtectionAlertEvent`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/app/Events/ExamProtectionAlertEvent.php#L37)) chứng minh:
  1. Tài khoản Sinh viên và Giảng viên đều đã kết nối `wss://smart-classroom-monitor.onrender.com`, vượt qua `POST /api/broadcasting/auth` và subscribe thành công private channel `exam-monitor.{phienId}.student.{sinhVienId}`.
  2. `phienGiamSat` đang ở trạng thái `'dang_dien_ra'`.

### Điểm nghẽn / Nguy cơ signaling đã phát hiện trong mã nguồn Production
1. **Giới hạn kích thước HTTP buffer của Reverb chỉ có `10,000` bytes (~10 KB) so với `65,536` bytes cho phép ở Controller:**
   - [`WebRtcSignalController.php`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/app/Http/Controllers/WebRtcSignalController.php#L137-L160) cho phép `data.sdp` tối đa `65536` ký tự và gọi đồng bộ `broadcast(new WebRtcSignalEvent(...))->toOthers()` (**không có `try/catch`**).
   - Tuy nhiên trong [`be/config/reverb.php`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/config/reverb.php#L39) và [dòng 89](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/config/reverb.php#L89), `max_request_size` và `max_message_size` mặc định là **`10_000`** (và [`be/docker/start.sh`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/docker/start.sh) không override biến này).
   - [`PusherBroadcaster`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/vendor/laravel/framework/src/Illuminate/Broadcasting/Broadcasters/PusherBroadcaster.php#L168-L173) đóng gói `WebRtcSignalEvent` thành JSON lồng 2 lớp (`data` là string JSON thoát ký tự `\\r\\n`) rồi POST HTTP sang Reverb; tại [`Reverb\Http\Request::from()`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/vendor/laravel/reverb/src/Servers/Reverb/Http/Request.php#L25-L26) và [`Server::createRequest()`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/vendor/laravel/reverb/src/Servers/Reverb/Http/Server.php#L80-L82), nếu tổng buffer HTTP vượt `10,000` bytes sẽ trả `413 Payload too large.` → `PusherBroadcaster` ném `BroadcastException` → `POST /api/webrtc/signal` trả **HTTP 500** đối với `offer` hoặc `answer` (trong khi cảnh báo điện thoại/tab chỉ ~400 bytes nên vẫn lọt bình thường).
2. **Độ trễ vòng lặp HTTPS nội bộ của `broadcast()` trên Render & Rate limit candidate đơn lẻ:**
   - Theo [`be/docker/start.sh`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/docker/start.sh#L12-L14), `REVERB_HOST=smart-classroom-monitor.onrender.com`, `REVERB_PORT=443`, `REVERB_SCHEME=https`: mỗi `POST /api/webrtc/signal` buộc PHP-FPM gọi HTTPS ra Cloudflare rồi vòng lại chính container Nginx → `127.0.0.1:8080`.
   - Khi chưa batch ICE candidate, mỗi lần thử nối bắn hàng chục request `/api/webrtc/signal` (dễ chạm giới hạn `180 req/phút/user` trên tài khoản Giảng viên nếu có nhiều ô hoặc retry lặp lại → **HTTP 429**).

> **Chưa đủ dữ liệu runtime để kết luận dừng ở bước signaling nào:** Do không có tài khoản thi sandbox và không được thử trên bài thi thật, hiện **chưa quan sát trực tiếp được HTTP status** (`200` / `409` / `422` / `429` / `500`) của `POST /api/webrtc/signal` cho từng loại `camera_ready`, `request_offer`, `offer`, `answer`, `candidate`.

---

## 3. Kiểm tra kết nối mạng (ICE / STUN / NAT / Firewall)

- **Cấu hình ICE thực tế:** Theo hiện tượng *"TURN chưa được cấu hình, chỉ có STUN"* khớp với [`WebRtcIceConfigController.php`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/app/Http/Controllers/WebRtcIceConfigController.php#L13-L35): hệ thống hiện chỉ cấp 3 Google STUN (`stun.l.google.com:19302`, `stun1`, `stun2`) và **không có candidate `typ relay` nào**.
- **Hệ quả kỹ thuật khớp với triệu chứng trên Production:**
  1. Signaling (`camera_ready`, `request_offer`, `offer`, `answer`, các `candidate` `host`/`srflx`) chạy qua HTTPS/WSS cổng 443 nên ít bị chặn.
  2. Khi bước sang ICE connectivity checks: nếu 2 thiết bị ở khác mạng, sau Symmetric NAT (4G/5G CGNAT, nhiều router nhà mạng), Wi-Fi trường học/doanh nghiệp chặn UDP P2P, hoặc trên cùng Wi-Fi có bật **AP/Client Isolation**, mọi cặp `host`/`srflx` đều thất bại.
  3. Phía UI với logic Phase 1 (`StudentCamera.vue` + `TeacherReceiverCore`) nhận trạng thái `connecting` → `iceConnectionState: checking` → `failed`/`disconnected` → `recovering` (retry tối đa 3 lần, mỗi lần thử lại đúng bộ STUN-only nên lặp lại thất bại) → timeout UI `20s` → đúng hiện tượng *"liên tục hiển thị Đang kết nối hoặc WebRTC timeout"*.

---

## 4. Kiểm tra luồng Video & Phân biệt lỗi truyền Media vs lỗi UI

- **Phía Sinh viên:** AI nhận diện khuôn mặt & phát hiện điện thoại hoạt động → chứng tỏ `GiamSatCamera.vue` đã `getUserMedia` thành công, video track đang `live` và `stream-ready` đã phát ra (nên `studentSender` có track để `addTrack()`).
- **Phân biệt "Không truyền được video" và "UI không hiển thị video":**
  - Trong Phase 1 đang chạy trên Vercel (`assets/index-D4q4aWzx.js`), [`StudentCamera.vue`](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/components/GiangVien/GiamSatThi/StudentCamera.vue#L357-L427) đã bỏ `display: none` (dùng `opacity: 0`), gắn `video.srcObject = remoteStream` ngay khi `ontrack` chạy, và lắng nghe `loadeddata`, `playing`, `unmute`, `requestVideoFrameCallback`.
  - Nếu `PeerConnection` lên được `connected` mà UI không hiện → mới là lỗi render/autoplay (`bytesReceived > 0`, `framesDecoded == 0`).
  - Hiện tại UI báo **Đang kết nối / WebRTC timeout** nghĩa là kết nối còn **chưa đạt `PeerConnection connected` hoặc chưa nhận được `ontrack`/RTP packets** (tức bị chặn ở **Signaling Offer/Answer** hoặc **ICE/NAT/TURN** trước khi video kịp chảy).

---

## 5. Đánh giá TURN Server & Kiến trúc đề xuất

### Dự án có thực sự cần TURN trên Production không?
- **Có — BẮT BUỘC** nếu muốn hệ thống hoạt động ổn định cho Sinh viên và Giảng viên ở nhiều mạng khác nhau (nhà riêng, ký túc xá, Wi-Fi trường học, 4G/5G) trên website Vercel + Render.
- STUN chỉ giúp đục lỗ cho Cone NAT; trên internet công cộng, các mạng Symmetric NAT / CGNAT / firewall trường học không thể thông P2P trực tiếp nếu thiếu TURN relay (`typ relay` qua UDP/TCP/TLS 443).

### Phương án cấu hình phù hợp & bảo mật cho kiến trúc Vercel + Render hiện tại
Kiến trúc hiện tại **đã thiết kế sẵn cơ chế bảo mật đúng chuẩn** tại [`WebRtcIceConfigController.php`](file:///D:/Capstone%201/Smart-Classroom-Monitor/be/app/Http/Controllers/WebRtcIceConfigController.php#L20-L41) và [`iceConfig.js`](file:///D:/Capstone%201/Smart-Classroom-Monitor/fe/src/services/webrtc/iceConfig.js#L31-L53):
- Frontend **không giữ secret TURN**, chỉ gọi `GET /api/webrtc/ice-config` (Sanctum Auth + `Cache-Control: private, no-store, max-age=0`).
- Backend sinh **credential tạm thời có hạn (HMAC-SHA1 TTL 10 phút, gắn theo từng `userId`)** từ `WEBRTC_TURN_URLS` và `WEBRTC_TURN_SHARED_SECRET` nằm hoàn toàn trong biến môi trường phía Backend (Render).
- **2 lựa chọn triển khai TURN (không thay đổi kiến trúc Vercel/Render):**
  1. **Coturn tự host trên 1 VPS nhỏ (tương thích 100% code Backend sẵn có):** Bật `use-auth-secret` với `static-auth-secret` trùng `WEBRTC_TURN_SHARED_SECRET`, mở UDP/TCP `3478` và **TURNS over TLS cổng `443` (`turns:turn.yourdomain.com:443?transport=tcp`)** để xuyên được cả Wi-Fi trường học chặn UDP. Chỉ cần điền env trên Render, **không cần sửa code Frontend/Backend**.
  2. **Managed TURN (Cloudflare Calls TURN / Metered / Twilio):** Nếu nhà cung cấp dùng REST API cấp token ngắn hạn thay vì Coturn shared-secret, Backend Render sẽ gọi API đó bằng API key server-side trong `WebRtcIceConfigController` và chỉ trả credential ngắn hạn về cho Frontend (tuyệt đối không đưa API key lên Vercel `VITE_*`).

---

## 6. Thông tin còn thiếu cần cung cấp để chốt 100% Root Cause thực tế

Vì đang ở chế độ **chỉ đọc** và không thể tự đăng nhập bài thi thật hay mở `chrome://webrtc-internals` trên thiết bị đang test của bạn, vui lòng thực hiện 1 lần test nhỏ trên **cùng một mạng Wi-Fi** (hoặc 2 tab trên cùng máy) rồi cung cấp 4 thông tin sau (che token nếu có):

1. **DevTools → Network** ở cả **Sinh viên** và **Giảng viên** (lọc chữ `webrtc`):
   - HTTP status code và response của `GET /api/webrtc/ice-config`, `POST /api/webrtc/signal` (đặc biệt các request có `type: "offer"` và `type: "answer"` — xem có bị **`409`**, **`422`**, **`429`**, hay **`500`** do Reverb `10,000` bytes hay không).
   - Ở Sinh viên: kiểm tra response của `POST /api/sinh-vien/bai-kiem-tra/{id}/bat-dau` xem `data.phienGiamSat` đã khác `null` chưa (để xác nhận Render đã chạy code Phase 1).
2. **DevTools → Console** của **Giảng viên** và **Sinh viên** ngay lúc kẹt *"Đang kết nối"*:
   - Chạy `window.__WEBRTC_LATENCY_METRICS__` trên Console phía Giảng viên (và Sinh viên) xem luồng dừng ở mốc nào (`camera_stream_ready`, `camera_ready_sent`, `camera_ready_received`, `offer_answer_completed`, `peer_connection_connected`, `remote_track_received`).
3. **Trang `chrome://webrtc-internals`** trên trình duyệt **Giảng viên** (hoặc **Sinh viên**) trong lúc đang *"Đang kết nối"*:
   - Mục **`signalingState`**, **`iceGatheringState`**, **`iceConnectionState`**, **`connectionState`**.
   - Bảng **`ICE candidate grid`** (có candidate `host`/`srflx` từ cả Local và Remote không, trạng thái pair đang `failed` hay `in-progress`, `bytesReceived` / `bytesSent` có tăng không).
4. **So sánh cùng mạng vs khác mạng:** Khi test 2 tab trên **cùng 1 máy tính** (hoặc 2 máy cùng Wi-Fi gia đình không bật AP Isolation) camera có lên không:
   - Nếu **cùng máy cũng không lên** → kẹt ở tầng signaling (`POST /api/webrtc/signal` `500`/Reverb `10KB` hoặc Render chưa deploy Phase 1).
   - Nếu **cùng máy lên ngay, khác mạng mới timeout** → xác nhận **100% do thiếu TURN Server**.
