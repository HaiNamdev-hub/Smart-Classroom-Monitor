# Báo cáo hoàn thiện phân hệ Admin

**Ngày kiểm tra:** 26/11/2026  
**Phạm vi:** 7 phase trong yêu cầu Admin audit. Kiểm thử ghi dữ liệu chạy trên SQLite `:memory:` theo `be/phpunit.xml`. Lệnh audit dữ liệu chỉ SELECT trên MySQL local đã xác minh là host nội bộ. Không kết nối Neon/Render/Vercel, không chạy migration, không sửa dữ liệu thật, không deploy/commit/push.

## 1. Executive Summary

Đã sửa đồng bộ tài khoản và hồ sơ Sinh viên, bảo vệ chuyển Giảng viên phụ trách trong lúc thi/giám sát/lượt làm còn mở, dọn route Admin khai báo trùng, mở rộng dashboard và bổ sung test Admin cùng công cụ kiểm tra toàn vẹn chỉ đọc.

Kết quả kiểm thử cục bộ: Laravel **91 passed, 869 assertions**; Frontend unit **18 passed**; Vite production build thành công bằng CLI với `--configLoader runner` và output trong Temp; PHP syntax và `git diff --check` PASS. Build mặc định `npm run build` vẫn gặp `EPERM` khi Vite ghi config bundle tạm vào `node_modules/.vite-temp`; workaround đã build đầy đủ 181 modules.

**Chưa đủ bằng chứng để xác nhận hoàn tất production:** browser E2E bị BLOCKED vì không có Chrome/Edge/Playwright trong môi trường; PostgreSQL staging bị BLOCKED vì không có staging connection/`psql` và Docker engine không trả server version. Không chạy migration nào.

## 2. Baseline

Git branch: `nam`; HEAD at start: `0dd7c13`. Worktree already contained uncommitted changes.

Theo báo cáo audit trước khi làm:

- Laravel: 75 tests / 795 assertions.
- AdminSafetyTest: 4 tests / 15 assertions.
- Frontend unit: 18 tests.
- Admin API: 19 route duy nhất.
- Vite build đã từng cần config loader runner do hạn chế quyền ghi thư mục tạm.
- Worktree có nhiều chỉnh sửa chưa commit từ Hybrid PC/Laptop, detector điện thoại và parser Word/PDF. Các chỉnh sửa đó được giữ nguyên; không reset hoặc hoàn nguyên hàng loạt.

Trong đợt này, PHPUnit dùng SQLite `:memory:`. `php artisan migrate:status` trước đó chỉ đọc trạng thái MySQL local; không có migration mới ở đợt này. Không dùng dữ liệu/credential của deployment.

## 3. Phase Completion Matrix

| Phase | Phát hiện và giải pháp | File chính | Kiểm thử | Trạng thái | Còn lại |
|---|---|---|---|---|---|
| 1 - Student account/profile | Before: creating a student role account did not create its required `sinh_vien` profile. Added transaction, validation, profile update, MSSV search, and history-preserving role handling. Profiles remain attached after changing away from student; history blocks role change. | `NguoiDungController.php`, `NguoiDung.php`, `api.php`, `QLNguoiDung/index.vue`, `AdminSafetyTest.php` | Create/update/transaction rollback, missing/duplicate student number, invalid department, role changes, search, hidden password and token revocation: PASS | **Fixed on SQLite** | PostgreSQL uniqueness/concurrency not verified. |
| 2 — Chuyển Giảng viên phụ trách lớp | Chuyển giáo viên hiện không kiểm tra kỳ thi/lượt làm. Transfer nay lock lớp và các bài tập, từ chối khi có phiên đang diễn ra, bài trong khung thời gian thi hoặc lượt làm chưa có submission. JOIN đối chiếu đúng `attempt.sinh_vien_id → sinh_vien.id` và `bai_nop.sinh_vien_id → nguoi_dung.id`. Tạo/bắt đầu phiên giám sát dùng cùng thứ tự lock lớp để giảm race với transfer. UI yêu cầu xác nhận. | `LopHocController.php`, `GiangVienApiController.php`, `QLLopHoc/index.vue`, `AdminSafetyTest.php` | Session active, exam active, attempt chưa nộp: bị từ chối; chuyển hợp lệ giữ membership; quyền lớp theo giáo viên cũ/mới: PASS trên SQLite | **Partially Fixed** | Cần stress/concurrency test trên PostgreSQL staging để xác nhận locking và transaction semantics thực tế. |
| 3 — Route trùng | Hai cụm route user/class bị khai báo lặp; đã giữ nguyên API/middleware/action và bỏ bản khai báo dư. | `api.php` | `route:list --path=admin --json`: 20 route (thêm route ngành), 0 cặp method+URI trùng; tất cả dưới Sanctum + `QuanTriVien`: PASS | **Fixed** | Không có thay đổi URL hiện hữu; API mới duy nhất là `/api/admin/nganh`. |
| 4 — Dashboard | Bổ sung số hồ sơ Sinh viên, account khóa, bài tập/kiểm tra, bài nộp, cảnh báo camera, sự kiện bảo vệ. Các nguồn cảnh báo giữ KPI tách biệt để tránh cộng trùng; cảnh báo cũ chưa xử lý vẫn giữ riêng. | `AdminController.php`, `TrangChu/index.vue`, `AdminSafetyTest.php` | Số liệu fixture từng nguồn khớp chính xác, quyền Admin: PASS | **Fixed** | Chưa thêm biểu đồ; giao diện dùng KPI hiện có. Không gộp các nguồn thành tổng cảnh báo giả định. |
| 5 - CRUD/RBAC | Admin routes are protected by Sanctum and the Admin role. Added tests for profile/account CRUD, validation, password token revocation, delete protections, permissions, search and dashboard. | `AdminSafetyTest.php`, existing controllers | 20 Admin feature tests: PASS | **Partially Fixed** | Full security matrix and browser CRUD E2E remain untested. Dynamic permission settings do not override Admin middleware. |
| 6 — UI/UX và browser E2E | Thêm trường MSSV/ngành/năm theo role Sinh viên, hiển thị MSSV/ngành trong danh sách, xác nhận đổi giáo viên, nút retry dashboard. Source CSS có table overflow và breakpoint responsive. | Ba component Admin Vue | Unit 18 PASS; production bundle PASS qua workaround | **BLOCKED cho E2E** | Chrome, Edge, Playwright/Puppeteer không cài trong runner; chưa chạy viewport/screenshot, console/network hoặc E2E đăng nhập. |
| 7 — PostgreSQL staging | Thêm command audit integrity chỉ SELECT, không in dữ liệu cá nhân; chạy trên MySQL local, tất cả 18 số đếm báo cáo bằng 0. Không thay schema. | `AuditAdminIntegrity.php` | Command PASS trên local; SQLite suite PASS | **BLOCKED cho PostgreSQL** | Không có staging PostgreSQL đã xác minh, không có `psql`; Docker CLI có nhưng không lấy được Docker server version. Chưa chạy migration/test PostgreSQL/EXPLAIN/concurrency. |

## 4. Root Cause Analysis

### Tài khoản Sinh viên thiếu hồ sơ

`NguoiDungController::themNguoiDung()` trước đây chỉ gọi `NguoiDung::create($data)`. Migration yêu cầu hồ sơ `sinh_vien` có `nguoi_dung_id`, `nganh_id`, `ma_sinh_vien`, `nam_trung_tuyen`; vì vậy tài khoản role Sinh viên có thể thiếu record cần cho nghiệp vụ thi/lớp. Giờ tạo hồ sơ cùng transaction, validate tất cả trường bắt buộc và dùng `sinh_vien.nguoi_dung_id` liên kết tài khoản. Không đổi foreign key.

### Chuyển giáo viên thiếu chốt trạng thái

`LopHocController::luuLopHoc()` trước đây lưu `giang_vien_id` ngay sau validation giáo viên. Không xét phiên đang chạy, cửa sổ bài thi hoặc attempt chưa nộp. Bổ sung transaction + lock cùng lớp/bài tập với luồng bắt đầu thi, xác minh hoạt động liên quan rồi mới đổi. Các lượt làm và bài nộp được đối chiếu qua hai loại ID theo FK, không đồng nhất chúng.

### Route lặp và dashboard thiếu số liệu

`api.php` có khai báo lặp cho danh sách/thêm/sửa người dùng và danh sách/thêm/sửa lớp. Route registry che việc khai báo dư, nên source đã được hợp nhất rõ ràng. Dashboard chỉ đếm user/lớp/giảng viên/session và bảng cảnh báo cũ; nay bổ sung các KPI còn thiếu, tách nguồn camera và protection để không làm sai tổng do trùng event giữa bảng.

## 5. Implementation Details

- `NguoiDungController`: endpoint danh sách ngành; validation role-aware; tạo account/profile transactionally; eager-load profile/ngành; tìm theo MSSV; thay đổi role bảo toàn hồ sơ có dữ liệu.
- `LopHocController`: chỉ kiểm tra chuyển giao khi `giang_vien_id` đổi; active session/exam/incomplete attempt trả HTTP 409 và không cập nhật lớp. Metadata khác vẫn lưu bình thường.
- `GiangVienApiController`: tạo/bắt đầu phiên khóa lớp trước, xác minh lại owner trong transaction để phối hợp với transfer.
- `AdminController`: KPI đều là count trực tiếp, có kiểm tra tồn tại bảng cho hai nguồn mở rộng.
- `AuditAdminIntegrity`: chỉ SELECT và chỉ xuất tên phép kiểm tra cùng số đếm. Lệnh chạy: `php artisan admin:audit-integrity`.
- Không có migration/database schema change.

### Kết quả audit dữ liệu local (read-only)

| Kiểm tra | Số lượng |
|---|---:|
| Account Sinh viên thiếu profile | 0 |
| Profile không có account | 0 |
| MSSV trùng | 0 |
| Profile thiếu trường bắt buộc | 0 |
| Email trùng | 0 |
| Mã lớp trùng | 0 |
| Lớp không có giảng viên hoạt động đúng role | 0 |
| Membership orphan | 0 |
| Bài tập không có lớp | 0 |
| Bài nộp thiếu account hoặc bài tập | 0 |
| Attempt thiếu profile | 0 |
| Membership rows without classroom | 0 |
| Assignments without creator account | 0 |
| Grades without submission | 0 |
| Legacy alerts without session or user | 0 |
| Camera alerts without user or assignment | 0 |
| Exam protection events without profile or assignment | 0 |
| Phiên giám sát thiếu lớp | 0 |

Các số đếm này chỉ phản ánh database MySQL local đã cấu hình tại thời điểm chạy; không đại diện Neon/production.

## 6. API Changes

- **Mới:** `GET /api/admin/nganh`, trong `auth:sanctum` + middleware `QuanTriVien`; trả `id`, `ma_nganh`, `ten_nganh` để điền form.
- `GET /api/admin/nguoi-dung`: giữ endpoint và phân trang; mở rộng search sang MSSV và response relation `sinh_vien.nganh`.
- `POST /api/admin/nguoi-dung/them-nguoi-dung`: nếu role là Sinh viên yêu cầu MSSV/ngành/năm; nếu role khác thì cấm các trường hồ sơ.
- `POST /api/admin/nguoi-dung/sua-nguoi-dung/{id}`: cập nhật hồ sơ hoặc quản lý chuyển role; history có liên quan được bảo toàn.
- `POST /api/admin/lop-hoc/sua-lop-hoc/{id}`: transfer không an toàn trả 409; endpoint/contract thành công giữ nguyên.
- `GET /api/admin/trang-chu/get-data`: thêm key KPI; giữ nguyên key cũ.
- Các route Admin còn lại giữ nguyên method, URI, controller và middleware.

## 7. Database Changes

Không tạo/chạy migration, không sửa constraint, không update/delete dữ liệu thật. Profile dùng nguyên schema hiện có; account/profile tạo trong transaction. PHPUnit sử dụng SQLite in-memory. Lệnh kiểm tra toàn vẹn chạy SELECT trên local MySQL, không ghi.

FK mapping xác nhận từ migration:

- `sinh_vien.nguoi_dung_id → nguoi_dung.id`.
- `thanh_vien_lop.sinh_vien_id → nguoi_dung.id`.
- `bai_nop.sinh_vien_id → nguoi_dung.id`.
- `bai_kiem_tra_luot_lam.sinh_vien_id → sinh_vien.id`.
- `sinh_vien.nganh_id → nganh.id`.

## 8. Security Review

- Không bỏ Sanctum hoặc `QuanTriVien`; `/admin/nganh` được bảo vệ giống các endpoint Admin khác.
- Password tiếp tục đi qua model cast `hashed`; response không chứa password; password/status/role đổi thì thu hồi token theo logic hiện hữu.
- Profile fields bị `prohibited` cho role không phải Sinh viên; MSSV unique/ngành exists/năm hợp lệ được validate server-side.
- Role changes away from student are rejected when attempts, drafts, events, submissions, camera history, or other dependent records exist. When allowed, the profile is retained to avoid cascade or information loss.
- Không đổi người tạo bài tập, người chấm hoặc dữ liệu lịch sử khi chuyển lớp.
- Không có browser pentest; đánh giá bảo mật chỉ dựa trên source và automated tests.

## 9. Automated Test Results

| Kiểm tra | Kết quả |
|---|---|
| `php artisan test` | **91 passed, 0 failed, 869 assertions** |
| AdminSafetyTest | **20 passed**, gồm role access, account/profile CRUD, validation, token revoke, permission idempotency, dashboard, lớp, route/API boundary và read-only audit command |
| `npm run test:unit` | **18 passed, 0 failed** |
| PHP syntax cho controllers/routes/command/test đã sửa | **PASS** |
| `php artisan route:list --path=admin --json` | **20 route, 0 duplicate method+URI** |
| `git diff --check` | **PASS**, chỉ cảnh báo quy ước CRLF/LF trong `api.php` |
| `npm run build` mặc định | **FAIL môi trường**: Vite EPERM ghi file config tạm trong `node_modules/.vite-temp` |
| Vite CLI workaround | **PASS**: 181 modules, output `C:/Users/Nam/AppData/Local/Temp/scm-admin-audit-build-final`; không ghi build output vào project |
| Migration trên DB vận hành | **Không chạy** |

Lệnh build workaround đã chạy từ `fe`: `node ./node_modules/vite/bin/vite.js build --configLoader runner --outDir <Temp>/scm-admin-audit-build --emptyOutDir`.

## 10. Browser E2E Results

**BLOCKED / chưa kiểm thử thực tế.** Kiểm tra môi trường không tìm thấy `msedge`, `chrome`, `chromium`, Playwright hoặc Puppeteer. Không tạo screenshot và không tuyên bố đã kiểm thử viewport. Source có responsive breakpoints ở dashboard, bảng có `overflow-x: auto`, modal giới hạn chiều cao theo viewport. Cần kiểm tra thủ công/E2E các kích thước 360×800, 390×844, 768×1024, 1024×768, 1366×768, 1920×1080 trước release.

## 11. PostgreSQL Staging Results

**BLOCKED.** Không phát hiện `psql`, không có URL/connection staging được xác minh; Docker CLI hiện diện nhưng Docker server không trả version. Không chạy migration, không chạy thử bằng SQLite rồi suy diễn thành PostgreSQL PASS. MySQL local integrity query là read-only; PHPUnit là SQLite in-memory. Cần staging PostgreSQL độc lập để kiểm migration, row locks, transaction concurrency, unique race, dữ liệu FK và query plans.

## 12. Before & After Comparison

| Hạng mục | Trước | Sau |
|---|---|---|
| Tạo account role Sinh viên | Không tạo profile | Account + hồ sơ bắt buộc trong transaction |
| Tìm tài khoản | Tên/email | Tên/email/MSSV |
| Role change away from student | Profile was unmanaged | Profile is retained; changes are blocked when dependent history exists |
| Chuyển Giảng viên lớp | Lưu trực tiếp | Chặn live session/exam/incomplete attempt; transaction/locks |
| Admin route declarations | Có khai báo trùng | 20 route registry, 0 duplicate method+URI |
| Dashboard | 5 KPI cơ bản | Thêm account khóa, student profile, assignments, submissions và cảnh báo theo nguồn |
| Admin tests | 4 tests / 15 assertions | 20 Admin tests; 91 total tests / 869 assertions |
| PostgreSQL/browser | Chưa có bằng chứng | Vẫn BLOCKED do môi trường không có staging/browser |

## 13. Changed Files

Các file được chỉnh trong phạm vi Admin đợt này:

- `be/app/Http/Controllers/NguoiDungController.php`
- `be/app/Http/Controllers/LopHocController.php`
- `be/app/Http/Controllers/GiangVienApiController.php` — dùng chung khóa lớp cho race với tạo/bắt đầu phiên.
- `be/app/Http/Controllers/AdminController.php`
- `be/app/Models/NguoiDung.php` — chuẩn hóa phần định dạng relation Sinh viên; mapping không đổi.
- `be/app/Console/Commands/AuditAdminIntegrity.php` — mới, read-only.
- `be/routes/api.php`
- `be/tests/Feature/AdminSafetyTest.php`
- `fe/src/components/Admin/QLNguoiDung/index.vue`
- `fe/src/components/Admin/QLLopHoc/index.vue`
- `fe/src/components/Admin/TrangChu/index.vue`
- `SMART_CLASSROOM_ADMIN_COMPLETION_REPORT.md` — file này.

Worktree vốn có nhiều file sửa/thêm trước khi bắt đầu task này (Hybrid mode, camera detector, import Word/PDF và báo cáo trước). Chúng không được reset; danh sách Git status bao gồm cả các thay đổi cũ này. Không thể coi toàn bộ diff hiện tại là chỉ thuộc Admin task.

## 14. Remaining Issues

1. Cần PostgreSQL staging để xác nhận locking/concurrency và tương thích engine; trạng thái phase 2 vẫn partial.
2. Cần browser E2E và screenshot trên viewport mục tiêu; chưa xác minh focus, modal, form, console/network thực tế.
3. Build mặc định bị EPERM do Vite temp directory; workaround build thành công nhưng nguyên nhân ACL/Windows process chưa được sửa.
4. Automated tests chưa bao phủ toàn bộ security matrix (XSS, CSRF/CORS, IDOR trên từng API, SQLi fuzzing).
5. Chưa chạy k6/performance trên dashboard hay API Admin.
6. Chuyển owner lớp có thể làm quyền truy cập các bản ghi lớp lịch sử tuân theo owner hiện tại; ứng dụng không sửa tác giả đề/giảng viên chấm. Chính sách lưu trữ và quyền xem dữ liệu lớp sau chuyển giao cần được xác nhận nghiệp vụ trước khi production.

## 15. Rollback Plan

- Không có migration hoặc database write cần rollback.
- Vì worktree có các chỉnh sửa người dùng chưa commit, **không** dùng `git checkout`, `git reset` hoặc khôi phục cả file.
- Nếu cần bỏ một phần: hoàn nguyên riêng các hunk Admin trong controllers, routes và Vue; xóa file mới `AuditAdminIntegrity.php`; bỏ các test Admin mới. Giữ lại hunk thay đổi tồn tại trước task.
- API `/api/admin/nganh` có thể được bỏ cùng route và UI gọi API đó nếu quyết định không bật form profile Sinh viên.
- Bản code rollback cần review diff theo hunk trước khi áp dụng; không thực hiện rollback tự động trong task này.

## 16. Deployment Readiness

**NOT READY FOR PRODUCTION.** Các thay đổi code và SQLite regression sẵn sàng đưa lên một staging cô lập để tiếp tục xác minh. Chỉ xem xét production sau khi browser E2E và PostgreSQL staging đều PASS, chính sách quyền xem lịch sử sau chuyển giáo viên được xác nhận, và cấu hình Vite build được xử lý/ghi nhận trong pipeline deploy. Không deploy trong đợt này.
