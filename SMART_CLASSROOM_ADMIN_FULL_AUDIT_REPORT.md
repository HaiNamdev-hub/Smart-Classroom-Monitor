# Báo cáo audit toàn diện phân hệ Admin

Ngày kiểm tra: 26/11/2026. Phạm vi: source Frontend/Laravel, migrations, API routes và automated tests trong workspace hiện tại. Không đăng nhập/call vào deployment, không kết nối Neon production, không chạy migration hay thao tác dữ liệu thật.

## 1. Tóm tắt

Admin hiện có bốn khu vực: Dashboard, quản lý tài khoản, quản lý lớp học và phân quyền. Các API quản trị nằm dưới `auth:sanctum` và middleware `QuanTriVien`, kiểm tra role/trạng thái từ người dùng đã xác thực ở Backend. Không thấy trang/API Admin quản lý đề thi hoặc phiên giám sát; Dashboard chỉ hiển thị một số thống kê liên quan.

Đã xác minh và sửa hai rủi ro xóa dữ liệu dây chuyền: xóa lớp có thể xóa bài tập/phiên giám sát theo cascade; xóa tài khoản có thể làm mất bài nộp, điểm, lượt thi hoặc dữ liệu giám sát. API nay từ chối thao tác khi còn bản ghi phụ thuộc, nhưng vẫn cho xóa lớp/tài khoản không có liên kết.

## 2. Inventory module

| Module | Frontend Page | API | Controller | Database | Status |
|---|---|---|---|---|---|
| Dashboard | `/admin/trang-chu` — `fe/src/components/Admin/TrangChu/index.vue` | `GET /api/admin/trang-chu/get-data` | `AdminController@getData` | `nguoi_dung`, `vai_tro`, `lop_hoc`, `phien_giam_sat`, `canh_bao` | Có; thống kê tổng user/lớp/giảng viên/phiên đang chạy/cảnh báo chưa xử lý, 5 lớp và 5 tài khoản gần nhất |
| Tài khoản | `/admin/ql-nguoi-dung` — `fe/src/components/Admin/QLNguoiDung/index.vue` | `GET/POST /api/admin/nguoi-dung...` | `NguoiDungController` | `nguoi_dung`, `vai_tro`; tham chiếu lớp, sinh viên, bài nộp, điểm, phiên | Có; tìm kiếm, lọc role/trạng thái, phân trang, thêm/sửa/khóa/xóa. Tạo tài khoản Sinh viên chưa tạo hồ sơ `sinh_vien` (xem mục 6) |
| Lớp học | `/admin/ql-lop-hoc` — `fe/src/components/Admin/QLLopHoc/index.vue` | `GET/POST /api/admin/lop-hoc...` | `LopHocController` | `lop_hoc`, `nguoi_dung`, `thanh_vien_lop`, `bai_tap`, `phien_giam_sat` | Có; tìm kiếm/lọc giảng viên/phân trang/thêm/sửa/xóa. Đã thêm chặn xóa còn dữ liệu phụ thuộc |
| Vai trò & quyền | `/admin/ql-vai-tro` — `fe/src/components/Admin/QLVaiTro/index.vue` | `/api/admin/vai-tro`, `/api/admin/phan-quyen/...` | `VaiTroController`, `ChucNangController`, `PhanQuyenController` | `vai_tro`, `nguoi_dung`, `chuc_nang`, `phan_quyen` | Có; xem quyền, cấp/gỡ quyền chức năng. Admin mặc định toàn quyền và không thể bị gỡ quyền qua API |
| Bài thi Admin | Không có route/page Admin | Không có API Admin riêng được khai báo | — | `bai_tap`, `bai_nop`, `diem`, `bai_kiem_tra_luot_lam` | Chưa triển khai trong Admin; Giảng viên quản lý nghiệp vụ bài thi |
| Phiên giám sát Admin | Không có route/page Admin | Không có API Admin riêng được khai báo | — | `phien_giam_sat`, cảnh báo/hoạt động/ảnh | Chưa triển khai; không có quyền xem video Admin được tìm thấy |

Admin layout và guard nằm tại `fe/src/layout/wrapper/admin.vue`, `fe/src/router/index.js`, `fe/src/router/checkToken.js`.

## 3. Đăng nhập, token và phân quyền

- API đăng nhập dùng `/api/dang-nhap`, `throttle:login`, chuẩn hóa email chữ thường, `Hash::check`, và từ chối tài khoản không hoạt động/đã khóa bằng cùng phản hồi 401.
- Sanctum cấp Bearer token với thời hạn một ngày; đăng xuất thu hồi token hiện tại. Cập nhật mật khẩu, trạng thái hoặc vai trò thu hồi token của tài khoản đó.
- `QuanTriVien` yêu cầu user đã auth, `trang_thai === hoat_dong` và role DB `quan_tri_vien`. Do đó sửa role trong DevTools/localStorage không cấp quyền cho API; Postman vẫn phải có token hợp lệ và đúng role.
- Role guard trên Vue chỉ điều hướng UX. Backend là ranh giới bảo mật thực tế.
- Có test hiện hữu cho login, hash/password không trả về, token hết hạn, logout/revoke, tài khoản khóa, rate limit; test mới xác nhận guest=401, Giảng viên/Sinh viên=403, Admin=200.
- Chưa có kiểm thử browser E2E hay kiểm tra cấu hình CORS/deployment. Không thử token production.

## 4. Mapping khóa ngoại và dữ liệu

Đối chiếu migration, không suy luận theo tên cột:

| Bảng/quan hệ | ID tham chiếu |
|---|---|
| `lop_hoc.giang_vien_id`, `bai_tap.nguoi_tao_id`, `thanh_vien_lop.sinh_vien_id`, `bai_nop.sinh_vien_id`, `diem.nguoi_cham_id`, `phien_giam_sat.nguoi_tao_id` | `nguoi_dung.id` |
| `sinh_vien.nguoi_dung_id` | `nguoi_dung.id`, unique; hồ sơ có khóa chính `sinh_vien.id` |
| `bai_kiem_tra_luot_lam.sinh_vien_id`, `bai_lam_nhap.sinh_vien_id`, `vi_pham_kiem_tra.sinh_vien_id`, `su_kien_bao_ve_bai_kiem_tra.sinh_vien_id`, `bai_kiem_tra_lua_chon_thiet_bi.sinh_vien_id` | `sinh_vien.id` |
| Bảng lịch sử giám sát cũ: `canh_bao`, `canh_bao_camera`, `hoat_dong`, `anh_man_hinh`.`sinh_vien_id` | `nguoi_dung.id` theo migration |

Lớp có cascade xuống bài tập và phiên giám sát; bài tập cascade tiếp xuống bài nộp/lượt liên quan. Tài khoản Sinh viên cascade xuống hồ sơ; hồ sơ cascade xuống lượt làm, nháp, vi phạm, sự kiện bảo vệ và lựa chọn thiết bị. Đây là nguyên nhân gốc của hai rủi ro xóa.

## 5. Sửa lỗi đã xác minh

### HIGH — xóa lớp làm mất bài thi/lịch sử

`LopHocController::xoaLopHoc()` chỉ kiểm tra thành viên, trong khi migration `bai_tap.lop_hoc_id` và `phien_giam_sat.lop_hoc_id` cascade khi lớp bị xóa. Lớp không còn thành viên nhưng vẫn có bài tập hoặc phiên có thể bị xóa cùng dữ liệu thi.

Đã chặn xóa nếu lớp còn thành viên, bài tập hoặc phiên giám sát. Thêm test xác nhận dữ liệu vẫn còn và vẫn xóa được lớp rỗng.

### HIGH — xóa tài khoản làm mất dữ liệu lịch sử

`NguoiDungController::xoaNguoiDung()` trước đây chỉ chặn self-delete và liên kết lớp. Tài khoản học viên đã rời lớp có thể còn `bai_nop`, điểm, lịch sử dùng `sinh_vien.id` hoặc cảnh báo/ảnh dùng `nguoi_dung.id`; các FK cascade có thể xóa dữ liệu đó.

Đã chặn xóa nếu tồn tại quan hệ lớp, bài tập do tạo, bài nộp, điểm đã chấm, phiên đã tạo hoặc hàng phụ thuộc trong bảng cảnh báo/hoạt động/ảnh và bảng dùng `sinh_vien.id`. Chỉ xóa tài khoản không có dữ liệu phụ thuộc. Không cập nhật/xóa bản ghi lịch sử.

## 6. Kết quả kiểm tra module và vấn đề còn lại

- **Dashboard:** truy vấn dùng `COUNT` trực tiếp; danh sách gần đây giới hạn 5, quan hệ giảng viên/vai trò eager-load, lớp dùng `withCount('thanhViens')`; source không cho thấy N+1 hoặc tải toàn bộ danh sách để đếm. KPI hiện có không bao gồm tổng Sinh viên, đề thi, bài nộp hay cảnh báo camera/thi mới; không tự suy rộng con số. Chưa đối chiếu với dữ liệu Neon.
- **Tài khoản:** có validation email unique, role tồn tại, trạng thái hợp lệ, hash password qua cast `hashed`; password được ẩn khỏi JSON. Không cho admin tự khóa/đổi role/xóa chính mình. Tạo role Sinh viên chỉ tạo `nguoi_dung`, không thu thập `ma_sinh_vien`, `nganh_id`, `nam_trung_tuyen` và không tạo hàng `sinh_vien`; đây là chức năng chưa hoàn chỉnh, nhưng không tự điền dữ liệu hồ sơ giả. Cần thiết kế form tạo hồ sơ Sinh viên trước khi coi luồng này hoàn chỉnh.
- **Lớp:** chỉ nhận giảng viên đang hoạt động có role `giang_vien`; mã lớp unique; danh sách phân trang và đếm thành viên. Cập nhật giảng viên lớp có thể đổi quyền vận hành lớp đang có kỳ thi; chưa có kiểm thử/chính sách khóa việc chuyển giao nên cần xác nhận nghiệp vụ trước khi thay đổi.
- **Vai trò/quyền:** API đang đặt trong Admin middleware. Admin mặc định toàn quyền; không thể thêm/gỡ quyền riêng khỏi role Admin. Không thấy password/sensitive token trong dữ liệu role. API và frontend thống nhất đường dẫn `/api/admin/...`.
- **Bài thi/giám sát:** Admin không có module quản lý trực tiếp; không kiểm tra chức năng không tồn tại và không mở rộng quyền.
- **Routes:** `api.php` khai báo một số tuyến tài khoản/lớp trùng lặp trong cùng nhóm middleware; route:list hiển thị 19 endpoint quản trị duy nhất. Đây là nợ bảo trì, không phải lỗi quyền đã tái hiện nên giữ nguyên.
- **Database/runtime:** migrations nguồn được đọc; không kết nối Neon nên driver/schema đang chạy, index vật lý, orphan/duplicate thực tế và quyền DB production là **NOT TESTED**.
- **Frontend:** kiểm tra được luồng route, API, form validation phía client/server, loading/error, confirm delete, pagination và cleanup timer tìm kiếm ở hai trang danh sách. Không có browser E2E nên responsive/click thực tế, console runtime và refresh trực tiếp trên Vercel là **NOT TESTED**.

## 7. Thay đổi và tests

Files thay đổi:

- `be/app/Http/Controllers/LopHocController.php` — chặn xóa lớp còn thành viên/bài tập/phiên.
- `be/app/Http/Controllers/NguoiDungController.php` — chặn xóa tài khoản còn liên kết/lịch sử ở cả hai kiểu ID.
- `be/tests/Feature/AdminSafetyTest.php` — test phân quyền API, bảo toàn attempt khi xóa tài khoản, bảo toàn bài thi khi xóa lớp và happy path cho đối tượng không liên kết.
- `SMART_CLASSROOM_ADMIN_FULL_AUDIT_REPORT.md` — báo cáo này.

| Kiểm thử | Kết quả |
|---|---|
| `php artisan test` trên SQLite in-memory theo `phpunit.xml` | **PASS — 75 tests, 795 assertions** |
| Admin-specific tests | **PASS — 4 tests, 15 assertions** |
| `npm run test:unit` | **PASS — 18/18** |
| Vite production build bằng CLI với `--configLoader=runner`, output tạm | **PASS — 181 modules** |
| PHP syntax các Admin controllers/middleware/test | **PASS** |
| `php artisan route:list --path=admin` | **PASS — 19 routes duy nhất** |
| `git diff --check` | **PASS** |
| Vercel/Render E2E, Neon schema/data audit, browser tests | **NOT TESTED** |

Lệnh `npm run build -- --configLoader=runner` không chạy được trong môi trường này vì Vite không được phép tạo file tạm trong `fe/node_modules/.vite-temp` (`EPERM`). Build tương đương bằng Vite CLI với config loader `runner` đã PASS ở thư mục output tạm. Không sửa quyền hoặc cài lại dependencies.

## 8. Mức độ hoàn thiện và deploy

| Module | Status | Bugs | Fixed | Tests | Remaining Issues |
|---|---|---|---|---|---|
| Auth/RBAC Admin | PASS theo source/test | Không tìm thấy vượt quyền Backend | — | Unauthorized/role test + DangNhapTest | Chưa E2E deployment |
| Dashboard | PARTIAL | Chưa có bằng chứng sai query | — | Bao phủ qua full suite gián tiếp | Chưa đối chiếu Neon; KPI giới hạn theo API hiện có |
| Quản lý tài khoản | PARTIAL | HIGH: cascade mất lịch sử; thiếu đồng bộ hồ sơ Sinh viên | Đã chặn cascade | Test xóa history; CRUD toàn bộ chưa có test Admin chuyên biệt | Bổ sung UI/API hồ sơ Sinh viên |
| Quản lý lớp | FIXED / PARTIAL | HIGH: cascade mất bài thi/phiên | Đã chặn và test | Delete có/không dữ liệu | Chưa kiểm thử chuyển giảng viên khi phiên đang chạy |
| Vai trò & quyền | PARTIAL | Chưa thấy lỗi bảo mật trong route guard | — | RBAC guard; thao tác CRUD quyền chưa có test riêng | Chưa browser test |
| Quản lý bài thi Admin | NOT IMPLEMENTED | — | — | Không áp dụng | Nghiệp vụ hiện ở Giảng viên |
| Phiên giám sát Admin | NOT IMPLEMENTED | — | — | Không áp dụng | Không có màn hình/API Admin; không xem video |

Trước khi deploy, chạy migration/status và kiểm tra constraint/index trên một Neon staging riêng; kiểm thử UI Admin bằng tài khoản giả và xác nhận nghiệp vụ tạo hồ sơ Sinh viên/chuyển giảng viên lớp. Không chạy migration hoặc sửa dữ liệu production trong đợt audit này.
