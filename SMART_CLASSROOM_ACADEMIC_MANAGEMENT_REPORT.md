# Báo cáo hoàn thiện quản lý đào tạo Admin

Ngày thực hiện: 26/11/2026

## Phạm vi và an toàn dữ liệu

- Đã hoàn thiện các luồng quản lý Khoa, Ngành, Sinh viên và thành viên lớp dựa trên schema có sẵn.
- Không tạo migration, không chạy migration trên MySQL vận hành, không sửa dữ liệu production và không thêm dữ liệu mẫu vào DB hiện tại.
- Laravel Feature Tests chạy bằng cấu hình PHPUnit `DB_CONNECTION=sqlite`, `DB_DATABASE=:memory:`. Các fixture chỉ tồn tại trong SQLite bộ nhớ của test.
- Không commit hoặc push.

## Schema đã xác minh

| Bảng | Quan hệ / ràng buộc chính |
| --- | --- |
| `khoa` | `id`, `ma_khoa` unique, `ten_khoa`, `mo_ta` nullable |
| `nganh` | `khoa_id → khoa.id`, `ma_nganh` unique toàn bảng, tên và mô tả |
| `sinh_vien` | `id` là ID hồ sơ; `nguoi_dung_id → nguoi_dung.id` unique; `nganh_id → nganh.id` restrict; MSSV unique; năm tuyển sinh |
| `nguoi_dung` | Tài khoản xác thực, `vai_tro_id`, tên, email, trạng thái |
| `lop_hoc` | `giang_vien_id → nguoi_dung.id`; mã lớp unique; tên lớp và mô tả |
| `thanh_vien_lop` | `lop_hoc_id → lop_hoc.id`; **`sinh_vien_id → nguoi_dung.id`**, unique theo lớp và tài khoản; trạng thái `dang_hoc`/`da_roi_lop` |

ERD theo khóa ngoại:

```text
khoa 1 ── * nganh 1 ── * sinh_vien * ── 1 nguoi_dung
                                      (nguoi_dung_id)
nguoi_dung 1 ── * thanh_vien_lop * ── 1 lop_hoc
               (sinh_vien_id)             │
nguoi_dung 1 ─────────────────────────────┘
               (giang_vien_id)
```

Không có quan hệ lớp học–ngành trong schema. Vì vậy danh sách lớp cho hồ sơ Sinh viên không bị lọc theo khoa/ngành. `khoa_id` chỉ được dùng để xác minh ngành thuộc khoa đã chọn; không được lưu thành cột dư trong `sinh_vien`.

## Nghiệp vụ đã triển khai

- **Khoa:** tìm kiếm, phân trang, thêm/sửa, số ngành trực thuộc; từ chối xóa khi còn ngành. Xóa và kiểm tra phụ thuộc nằm trong transaction/row lock.
- **Ngành:** tìm kiếm, lọc khoa, phân trang, thêm/sửa, số hồ sơ Sinh viên; từ chối xóa khi còn hồ sơ. Mã ngành tuân theo unique toàn bảng hiện có.
- **Tài khoản Sinh viên:** form có khoa → ngành phụ thuộc, MSSV, năm tuyển sinh và lựa chọn nhiều lớp không bắt buộc. Backend xác minh cặp khoa/ngành. Tạo tài khoản, hồ sơ và membership trong transaction.
- **Sửa membership:** lớp được bỏ chọn chuyển sang `da_roi_lop`; bản ghi không bị xóa. Các lớp được chọn giữ hoặc khôi phục cùng membership unique hiện tại. Không cho thay đổi membership khi lớp có phiên giám sát đang chạy hoặc lượt thi đang hoạt động chưa nộp.
- **Quản lý thành viên lớp:** xem/tìm kiếm theo tên, email, MSSV; lọc theo khoa, ngành, năm tuyển sinh; thêm Sinh viên hoạt động chưa tham gia; gỡ bằng cách đánh dấu rời lớp. Thêm được serialize theo khóa lớp để tránh tạo bản ghi trùng khi hai request đồng thời.
- **Xóa/chuyển lớp:** giữ các chốt an toàn hiện có. Lớp có thành viên hoặc lịch sử bài tập/giám sát không thể bị xóa; chuyển giảng viên vẫn bị từ chối khi bài thi/phiên/lượt chưa nộp còn hoạt động.
- **Dashboard:** số khoa/ngành và phân bổ hồ sơ Sinh viên theo khoa/ngành được truy vấn động; không hard-code dữ liệu.
- **Phân quyền:** các endpoint mới nằm trong nhóm Sanctum và middleware Admin `QuanTriVien`; API cũ `/admin/nganh` được giữ và chỉ thêm trường `khoa_id` để không phá form cũ.

## API mới và cập nhật

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| GET/POST | `/api/admin/khoa` | Danh sách/tạo khoa |
| PUT/DELETE | `/api/admin/khoa/{id}` | Sửa/xóa có bảo vệ phụ thuộc |
| GET/POST | `/api/admin/quan-ly-nganh` | Danh sách/lọc/tạo ngành |
| PUT/DELETE | `/api/admin/quan-ly-nganh/{id}` | Sửa/xóa có bảo vệ phụ thuộc |
| GET | `/api/admin/lop-hoc/{classId}/sinh-vien` | Danh sách thành viên và bộ lọc |
| GET | `/api/admin/lop-hoc/{classId}/sinh-vien/co-the-them` | Tìm Sinh viên hoạt động chưa tham gia |
| POST | `/api/admin/lop-hoc/{classId}/sinh-vien` | Thêm/khôi phục membership bằng `nguoi_dung_id` |
| DELETE | `/api/admin/lop-hoc/{classId}/sinh-vien/{userId}` | Đánh dấu rời lớp, không xóa lịch sử |

Các API cũ tạo/sửa tài khoản, danh sách lớp và dashboard được mở rộng tương thích ngược. Danh sách lớp nhận thêm `per_page` tối đa 100; số thành viên đếm riêng trạng thái `dang_hoc`.

## Giao diện

- Thêm trang `/admin/ql-khoa` và `/admin/ql-nganh`, có tìm kiếm, phân trang, modal thêm/sửa, xóa có xác nhận, loading/error/empty state.
- Sidebar có nhóm “Quản lý đào tạo”: Khoa, Ngành, Lớp học.
- Form Sinh viên tại Quản lý người dùng hỗ trợ chọn khoa, ngành theo khoa và nhiều lớp tùy chọn; form không ép phân lớp.
- Quản lý lớp có modal xem, lọc, thêm và gỡ thành viên.
- Dashboard có KPI khoa/ngành và bảng số Sinh viên theo khoa/ngành.
- Các modal dùng `Teleport` đến `body`; giao diện theo kiểu sáng của các trang Admin hiện hữu.

## Files tạo/sửa trong phạm vi

Tạo mới:

- `be/app/Http/Controllers/AdminLopHocThanhVienController.php`
- `be/app/Http/Controllers/KhoaController.php`
- `be/app/Http/Controllers/NganhController.php`
- `fe/src/components/Admin/QLKhoa/index.vue`
- `fe/src/components/Admin/QLNganh/index.vue`

Sửa:

- `be/routes/api.php`
- `be/app/Http/Controllers/NguoiDungController.php`
- `be/app/Http/Controllers/LopHocController.php`
- `be/app/Http/Controllers/AdminController.php`
- `be/tests/Feature/AdminSafetyTest.php` (bổ sung test vào file có sẵn)
- `fe/src/router/index.js`
- `fe/src/layout/wrapper/admin.vue`
- `fe/src/components/Admin/QLNguoiDung/index.vue`
- `fe/src/components/Admin/QLLopHoc/index.vue`
- `fe/src/components/Admin/TrangChu/index.vue`

Không có file migration được tạo.

## Kiểm thử

- `php artisan test`: **PASS — 99 tests, 929 assertions**, PHPUnit dùng SQLite `:memory:`.
- `AdminSafetyTest`: **PASS — 28 tests, 149 assertions**, bao gồm CRUD khoa/ngành, chặn xóa phụ thuộc, khoa/ngành không khớp, ID tài khoản khác ID hồ sơ, membership thêm lặp không tạo trùng, bộ lọc thành viên, gỡ không xóa lịch sử, và chặn gỡ trong phiên giám sát.
- `npm run test:unit`: **PASS — 18/18**. Bộ unit test hiện tại không mount trực tiếp component quản trị mới.
- PHP syntax (`php -l`) cho controller, routes và feature test đã sửa: **PASS**.
- `php artisan route:list --path=api/admin`: xác nhận các API mới được đăng ký dưới nhóm admin.
- `git diff --check`: **PASS**.
- `npx vite build --configLoader runner --outDir ../.tmp-academic-build --emptyOutDir`: **PASS**, build production 185 modules; thư mục output tạm đã được xóa sau kiểm tra.
- Lệnh `npm run build` chuẩn **bị chặn bởi EPERM** khi Vite cố ghi file timestamp vào `fe/node_modules/.vite-temp`. Build bằng config loader runner thành công trên cùng source.

## Chưa kiểm chứng / giới hạn

- Chưa thực hiện browser E2E hoặc chụp ảnh modal ở kích thước màn hình thật. Build xác minh compile, không xác minh thao tác UI trên trình duyệt.
- Máy chạy kiểm tra không có executable Chrome/Edge/Chromium trong PATH; không thể chụp screenshot trình duyệt trong phiên này.
- Chưa chạy PostgreSQL; Feature Tests dùng SQLite in-memory. Cần kiểm thử MySQL staging và PostgreSQL staging nếu triển khai trên các hệ này.
- Form phân lớp hiển thị tối đa 100 lớp trong một lần tải; hệ thống có hơn 100 lớp cần bổ sung bộ tìm/lọc lớp riêng cho form tài khoản.
- Tìm kiếm thành viên gửi request khi nhập; có thể bổ sung debounce nếu lớp có lượng thành viên lớn.
- Do worktree đã có nhiều thay đổi chưa commit từ các công việc trước, không nên hoàn nguyên toàn bộ file hiện hữu để rollback. Chỉ gỡ đúng route/view/controller mới hoặc hoàn tác các hunks thuộc phạm vi báo cáo.

## Rollback an toàn

Không cần rollback database vì không có migration hay ghi production. Nếu cần tắt phần này, gỡ các route mới và controller membership, bỏ hai route Vue/sidebar tương ứng cùng component Khoa/Ngành; hoàn tác riêng các thay đổi liên quan đến form Sinh viên, modal lớp và dashboard. Giữ nguyên các chỉnh sửa sẵn có khác trong worktree.
