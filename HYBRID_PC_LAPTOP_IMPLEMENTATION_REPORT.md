# Báo cáo triển khai HYBRID_PC_LAPTOP

## Kết quả

Đã mở rộng hình thức bài kiểm tra thứ ba `HYBRID_PC_LAPTOP`, giữ nguyên hai hình thức cũ. Giảng viên chỉ cấu hình hình thức cho bài; không có chức năng phân công Sinh viên.

## Backend và dữ liệu

- `ExamMode` nhận diện Hybrid, lưu lựa chọn `LAPTOP` hoặc `LAB_PC` và tính yêu cầu camera dựa trên lựa chọn đã lưu. Bài Online cũ vẫn mặc định cần camera; bài Lab cũ vẫn không cần camera.
- Migration additive `2026_11_22_000001_create_exam_device_choices_table.php` tạo bảng `bai_kiem_tra_lua_chon_thiet_bi`, khóa duy nhất theo bài thi và hồ sơ Sinh viên. `sinh_vien_id` tham chiếu `sinh_vien.id`, phù hợp với bảng lượt làm; xác thực membership vẫn dùng `nguoi_dung.id`.
- API `PUT /api/sinh-vien/bai-kiem-tra/{baiTapId}/chon-thiet-bi` nằm trong nhóm Sanctum. Backend tự xác định tài khoản và hồ sơ, chỉ cho chọn PC khi có phiên giám sát đang chạy của đúng lớp và bài thi (hoặc phiên lớp chưa gắn bài). Không nhận `cameraRequired` từ client.
- Lựa chọn được trả về từ API tải bài/trạng thái. Có thể thay đổi trước khi bắt đầu; sau khi có lượt làm, Backend trả `409` nếu đổi. `startExam` đọc lại lựa chọn bên trong transaction/lock và chỉ yêu cầu `cameraReady` với Laptop. Attempt chỉ được tạo một lần như luồng cũ.
- Cảnh báo camera, bằng chứng và sự kiện bảo vệ áp dụng ngưỡng camera theo từng hồ sơ. PC không ghi cảnh báo camera và không được signaling WebRTC cho bài thi đã gắn; rời tab vẫn dùng cơ chế chung.
- Migration chỉ chạy trong test Laravel với SQLite `:memory:` theo `be/phpunit.xml`. **Chưa chạy migration trên MySQL/staging/production.**

## Giao diện

- Giảng viên có lựa chọn thứ ba tại cấu hình hình thức bài thi, không có bảng phân công.
- Sinh viên Hybrid chọn Laptop hoặc PC trước bước fullscreen/bắt đầu. Lựa chọn được lưu trên server, nên tải lại sẽ giữ trạng thái; Laptop bật luồng camera hiện có, PC không mount `GiamSatCamera`.
- Phiên giám sát hiển thị số Laptop, PC và chưa chọn. Camera grid và phân trang tối đa 9 chỉ gồm Sinh viên cần camera; thẻ PC thể hiện trạng thái lượt làm/rời tab và không bị báo timeout camera.

## Các file thay đổi

- Backend: `ExamMode.php`, `SinhVienKiemTraController.php`, `GiangVienExamModeController.php`, `GiangVienApiController.php`, `SinhVienCanhBaoCameraController.php`, `SinhVienBaoVeBaiKiemTraController.php`, `WebRtcSignalController.php`, `routes/api.php`.
- Migration: `2026_11_22_000001_create_exam_device_choices_table.php`.
- Frontend: `services/examMode.js`, `GiangVien/BaiTap/HinhThucKiemTra.vue`, `GiangVien/GiamSatThi/index.vue`, `SinhVien/LamBaiKiemTra/index.vue`.
- Tests: `be/tests/Feature/ExamModeTest.php`, `fe/tests/exam-mode.test.js`.

## Kiểm thử

- `php artisan test`: **PASS**, 68 tests, 765 assertions, SQLite in-memory.
- Hybrid-focused tests: **PASS** — cấu hình chế độ, yêu cầu lựa chọn, Laptop cần camera, PC yêu cầu phiên giám sát đang chạy, PC không cần camera, refresh trả lựa chọn, đổi sau start bị chặn, PC bị từ chối cảnh báo camera, lưu nháp, nộp bài, lưu đúng ID người dùng/hồ sơ và điểm 10. WebRTC identity regression cũng PASS.
- PHP syntax checks cho controller, helper và migration: **PASS**.
- `npm run test:unit`: **PASS**, 12/12.
- Vite production build: **PASS**, 180 modules; build ghi ra `performance-tests/results/hybrid-build-final` để tránh đụng output hiện có.
- `git diff --check`: **PASS**.
- Không kiểm thử trực tiếp bằng hai trình duyệt, webcam/MediaPipe thực tế hoặc Reverb đang chạy.

## Kích hoạt staging an toàn

1. Sao lưu staging và xác nhận DB name/host riêng, không phải `smart_classroom_monitor`.
2. Áp dụng migration mới trên staging bằng `php artisan migrate --path=database/migrations/2026_11_22_000001_create_exam_device_choices_table.php`.
3. Cấu hình một bài thi thành `HYBRID_PC_LAPTOP`; khởi chạy phiên giám sát đúng lớp/bài.
4. Kiểm thử một tài khoản Laptop và một tài khoản PC trong hai phiên đăng nhập; refresh, autosave, rời tab, nộp/chấm bài; xác nhận giám sát chỉ tạo camera tile cho Laptop.
5. Chỉ triển khai production theo quy trình migration thông thường sau khi nghiệm thu staging. Không có migration nào được chạy trên dữ liệu production trong công việc này.

## Giới hạn còn lại

- Cho phép PC dựa trên sự tồn tại của phiên giám sát `dang_dien_ra` đúng lớp, gắn đúng bài thi hoặc phiên lớp chưa gắn bài. Đây là điều kiện máy chủ hiện có thể xác minh; hệ thống chưa có danh sách/phân quyền vị trí phòng máy cụ thể.
- Giao diện hiện chưa có nút đổi lựa chọn sau khi đã lưu nhưng trước khi bắt đầu; API cho phép cập nhật ở giai đoạn này. Nếu cần đổi trước khi start, hiện cần gọi API lựa chọn lại hoặc bổ sung nút đổi thiết bị ở giao diện.
- Cần kiểm thử trình duyệt thật với thiết bị Laptop/PC và xác minh Reverb/WebRTC trên staging trước khi coi là nghiệm thu vận hành.
