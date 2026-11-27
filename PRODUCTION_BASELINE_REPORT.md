# Production baseline — Smart Classroom Monitor

**Kết luận baseline:** chưa an toàn để phát hành. Baseline ghi nhận workspace hiện tại ngày 27/11/2026, trước khi thực hiện cleanup/optimization bổ sung. Không có cleanup code/backend nào được thực hiện trong lượt audit này.

## Trạng thái nguồn

- Branch: `nam`.
- Workspace có khoảng 56 file tracked đang sửa, nhiều file mới (bao gồm controller, migration, tests và các báo cáo); đây là thay đổi có trước audit và được giữ nguyên.
- `git diff --check`: PASS; Git chỉ cảnh báo line ending ở một vài file.
- `.env` backend không được Git track và bị ignore.
- Có lockfiles cho Frontend và Backend.

## Phiên bản được xác minh từ cấu hình/runtime

- Frontend manifest: Vue 3.5.x, Vite 6.x, plugin Vue 5.x; môi trường hiện tại Node 22.14.0, npm 10.9.2.
- Backend manifest: PHP `^8.2`, Laravel `^12.0`, Reverb `^1.0`, Sanctum `^4.0`; runtime hiện tại PHP 8.5.12, Composer 2.8.12.
- Composer validate: PASS.
- Docker CLI có trên máy; không tìm thấy cấu hình Dockerfile/Render/Nginx/Vercel trong danh sách cấu hình được rà nhanh ở root/backend. Chưa kiểm thử container.

## Test baseline và sự cố an toàn

- Frontend `npm run test:unit`: PASS 18/18.
- Frontend `npm run build`: FAIL do Vite không thể tạo file timestamp tại `fe/node_modules/.vite-temp/` (`EPERM`). Build workaround từ lượt typography trước không thay thế được kết quả build mặc định.
- Backend `php artisan test`: **KHÔNG HỢP LỆ / KHÔNG AN TOÀN**. Dù `be/phpunit.xml` đặt `DB_CONNECTION=sqlite` và `DB_DATABASE=:memory:`, tiến trình thực tế báo `Connection: mysql`, `Host: 127.0.0.1`, `Database: smart_classroom_monitor`. Nhiều test dùng `RefreshDatabase`, có thể gọi `migrate:fresh` trên connection mặc định. Lượt test vì thế có khả năng đã xóa/re tạo schema và làm mất dữ liệu trước đó trong DB này. Không chạy thêm test, artisan DB, hoặc truy vấn trên database này.
- Backend test đã kết thúc với 26 failed / 73 passed, nhưng kết quả không được dùng để đánh giá sản phẩm vì test đã chạy sai DB. Một số lỗi cụ thể gồm cấu hình kết nối không đúng, fixtures giả định ID SQLite, lỗi FK trong seeder, và logging permission.
- Không có số liệu benchmark thực tế. RPS, p95/p99, query latency/count, CPU/RAM, WebRTC/WebSocket và 30–50 concurrent users đều NOT MEASURED.

## Ưu tiên xử lý trước khi tiếp tục

1. Tạm dừng các tiến trình có thể kết nối DB và không chạy `php artisan test`, `migrate`, `db:seed` hoặc thao tác ghi.
2. Chủ sở hữu/DBA kiểm tra trạng thái DB bằng quy trình read-only và khôi phục từ backup/PITR nếu dữ liệu/schema bị ảnh hưởng. Báo cáo này không xác nhận dữ liệu hiện tại còn nguyên.
3. Trước khi chạy bất kỳ test nào, thiết lập process environment cưỡng chế `APP_ENV=testing`, `DB_CONNECTION=sqlite`, `DB_DATABASE=:memory:` hoặc file test mới; chạy guard kiểm tra connection/database name trước khi khởi động Laravel test.
4. Chỉ chạy test DB sau khi chứng minh kết nối không thể trỏ vào `smart_classroom_monitor`; dùng DB riêng và tài khoản không có quyền trên DB thật.

## Giới hạn baseline

Đây chưa phải audit đầy đủ từng route, query, permission, dependency, deployment runtime, PostgreSQL/Neon hay luồng browser. Không có staging credentials và không chạy kiểm thử ghi dữ liệu staging/production. Chi tiết release gates và danh sách BLOCKED nằm trong `SMART_CLASSROOM_PRODUCTION_READINESS_REPORT.md`.
