# Báo cáo sửa lỗi hiển thị Modal Admin

Ngày: 26/11/2026  
Phạm vi: Modal thêm/sửa tài khoản và lớp học trong Frontend Admin. Không thay Backend, API, database hoặc nghiệp vụ CRUD.

## Nguyên nhân gốc

Hai trang dùng tên lớp CSS chung `modal`, `modal-header` và `modal-footer`. Frontend nạp Bootstrap 5.3.8 toàn cục từ `main.js`. Quy tắc Bootstrap `.modal` đặt `display: none` mặc định; vì thế khi `showModal` là true, lớp backdrop riêng vẫn hiện và làm tối/blur màn hình, trong khi phần tử hộp thoại vẫn bị Bootstrap ẩn. Điều này khớp với hiện tượng quan sát được tại localhost.

Đã đối chiếu trực tiếp `node_modules/bootstrap/dist/css/bootstrap.css`: quy tắc `.modal` có `position: fixed` và `display: none`. Các selector scoped của component không ghi đè `display`, nên tăng z-index không giải quyết nguyên nhân.

`admin.vue` không đặt `transform`, `filter`, `backdrop-filter` hoặc `overflow: hidden` trên `.admin-app`, `.admin-body` hay `.admin-content`. Vì vậy layout cha không phải nguyên nhân chính. Dù vậy, hai modal nay được Teleport ra `body` để tránh bị giới hạn bởi stacking context của layout trong tương lai.

## Thay đổi

- Đổi tên lớp nội dung thành `admin-crud-modal`, `admin-crud-modal-header`, `admin-crud-modal-footer`, tránh xung đột selector Bootstrap.
- Teleport modal tài khoản và lớp học tới `body`; chỉ tạo backdrop khi `showModal` true. Khi đóng hoặc unmount, Vue gỡ cả modal lẫn backdrop.
- Bổ sung `role="dialog"`, `aria-modal` và liên kết tiêu đề cho hai hộp thoại.
- Đặt giới hạn chiều cao theo viewport với cuộn bên trong modal và cuộn dự phòng trên overlay. Không khóa scroll body, nên không có trạng thái khóa scroll cần khôi phục.
- Giữ nguyên CSS dark theme, validation, API và nghiệp vụ CRUD.

## Modal trong phân hệ Admin

| Chức năng | Cách hiển thị | Kết quả source/build |
|---|---|---|
| Thêm/sửa người dùng, gồm trường đổi mật khẩu và trạng thái khóa/mở khóa | Modal tùy chỉnh | Đã sửa selector; Vue production build PASS. Browser interaction chưa chạy được. |
| Xóa người dùng | `window.confirm` của trình duyệt | Không dùng modal CSS tùy chỉnh; không bị xung đột Bootstrap này. |
| Thêm/sửa lớp học | Modal tùy chỉnh | Đã sửa selector; Vue production build PASS. Browser interaction chưa chạy được. |
| Xóa lớp học | `window.confirm` của trình duyệt | Không dùng modal CSS tùy chỉnh. |
| Xác nhận chuyển giảng viên | `window.confirm` của trình duyệt | Không dùng modal CSS tùy chỉnh. |
| Modal chia sẻ dùng chung trong Admin | Không tìm thấy | Hai trang trên là nơi duy nhất dùng modal tùy chỉnh trong Admin. |

## Kiểm thử và giới hạn

- `npm run test:unit`: **18 PASS**.
- Vite build dùng `--configLoader runner` và output trong thư mục Temp: **PASS**, 181 modules.
- `git diff --check`: **PASS**; còn cảnh báo chuẩn hóa CRLF/LF ở file đã sửa.
- Đã rà selector Bootstrap, modal markup và CSS cha trong Admin layout.
- Không có Chrome, Edge, Chromium, Playwright, Puppeteer hoặc jsdom trong môi trường hiện tại. Vì vậy chưa thể xác minh DOM/render/click thật, chụp screenshot, hay xác nhận riêng các viewport 390×844, 768×1024, 1025×556, 1366×768 và 1920×1080. Kích thước đó được xử lý bằng CSS viewport-relative, nhưng trạng thái ở từng viewport vẫn **NOT TESTED trực quan**.
- Không chạy Backend test vì thay đổi chỉ thuộc Frontend.

## Files

- `fe/src/components/Admin/QLLopHoc/index.vue`
- `fe/src/components/Admin/QLNguoiDung/index.vue`
- `SMART_CLASSROOM_ADMIN_MODAL_FIX_REPORT.md`

### Khôi phục file trong lúc debug

Trong lượt debug, một lệnh PowerShell chẩn đoán đã vô tình chuyển hướng kết quả tìm kiếm vào `QLLopHoc/index.vue`. Tôi đã khôi phục component từ VS Code Local History gần nhất và đối chiếu lại các thay đổi làm việc đã có trong diff (xác nhận chuyển giảng viên, cảnh báo dữ liệu phụ và chống response danh sách cũ ghi đè), sau đó áp dụng sửa modal. Build và diff check sau khôi phục đều PASS. Không khôi phục hoặc thay đổi các file khác.

## Kết luận

Nguyên nhân xác định được là xung đột `.modal { display: none }` từ Bootstrap, không phải z-index hoặc transform của layout cha. Sửa selector và đưa modal ra khỏi layout bằng Teleport đã hoàn tất ở source. Chức năng **chưa được xác minh trực quan trên browser** do môi trường thiếu trình duyệt; cần mở localhost và bấm các modal tại năm kích thước màn hình nêu trên trước khi kết luận E2E PASS.
