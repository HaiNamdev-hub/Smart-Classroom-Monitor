# Smart Classroom Monitor — Production Readiness

**Ngày:** 27/11/2026  
**Quyết định:** **NOT READY**  
**Phạm vi lượt này:** baseline, static configuration review và regression checks an toàn đến thời điểm phát hiện môi trường test dùng nhầm MySQL. Sau phát hiện, mọi kiểm tra Backend/database đã dừng.

## 1. Tóm tắt điều hành

Không thể xác nhận release readiness. Blocker nghiêm trọng là `php artisan test` đã kết nối tới `127.0.0.1:3306/smart_classroom_monitor` dù `phpunit.xml` khai báo SQLite memory. Các Feature Test dùng `RefreshDatabase`; Laravel có thể thực hiện `migrate:fresh` trên connection đó. Vì vậy có khả năng schema và dữ liệu trước đó đã bị reset. Trạng thái dữ liệu cần được DBA/chủ sở hữu xác minh và phục hồi trước mọi thao tác tiếp theo. Không khẳng định dữ liệu còn nguyên.

Các kiểm tra Frontend hiện có: unit 18/18 PASS; lệnh build mặc định FAIL do EPERM trong Vite `.vite-temp`. Backend suite không hợp lệ và không được coi là PASS. Không thực hiện code cleanup/optimization trong lượt này vì workspace có nhiều thay đổi chưa commit và rủi ro dữ liệu cần ưu tiên xử lý.

## 2. Kiến trúc và cấu hình được đọc

- Vue 3 + Vite, Axios, Laravel Echo/Pusher client, MediaPipe Tasks Vision.
- Laravel 12, Sanctum 4, Reverb 1, PHP constraint `^8.2`, PhpSpreadsheet, PHPWord, PDFParser.
- Runtime cục bộ: Node 22.14.0, npm 10.9.2, PHP 8.5.12, Composer 2.8.12.
- Frontend Vite API proxy target local `127.0.0.1:8000`.
- WebRTC ICE frontend có STUN fallback Google; TURN được lấy từ API nếu cấu hình. Chưa xác minh TURN production.
- Repository có `performance-tests/exam-flow.k6.js`; script giới hạn target local port 8001.
- Có lockfiles Frontend/Backend. `.env` backend ignored và untracked.
- Không tìm thấy cấu hình Dockerfile, Render, Nginx hay Vercel trong các đường dẫn/config pattern được kiểm tra nhanh; deployment thực tế chưa được xác minh.

## 3. Baseline, cleanup và tối ưu

| Hạng mục | Kết quả | Bằng chứng/giới hạn |
|---|---|---|
| Git baseline | PASS đọc được | Branch `nam`; khoảng 56 tracked files modified và nhiều files untracked đã có trước lượt này. Không reset/clean/commit/push. |
| `git diff --check` | PASS | Chỉ có cảnh báo line endings. |
| `composer validate --no-check-publish` | PASS | `composer.json` hợp lệ. |
| Frontend unit tests | PASS | 18/18. |
| Frontend production build mặc định | FAIL | EPERM tạo `fe/node_modules/.vite-temp/vite.config.js.timestamp-*.mjs`. |
| Backend Laravel suite | BLOCKED/INVALID | Đã kết nối nhầm MySQL `smart_classroom_monitor`; 26 failed / 73 passed không đại diện kết quả hợp lệ. |
| Source cleanup, dead code, unused dependencies | NOT COMPLETED | Không xóa code/dependency vì chưa có bằng chứng an toàn trong audit tổng thể. |
| Vue/API/database profiling | NOT MEASURED | Không có profiler, browser trace hay DB staging an toàn. |
| Bundle before/after | NOT MEASURED | Build chuẩn hiện lỗi; không có baseline artifact đáng tin cậy trong lượt này. |

## 4. Sự cố kiểm thử DB — CRITICAL

**Root cause đã xác minh:** process test dùng MySQL DB `smart_classroom_monitor`, trong khi PHPUnit config dự định SQLite `:memory:`. Laravel environment/config hiệu lực không tuân theo cấu hình test như dự kiến. Test `DatabaseSeederTest` và nhiều test khác dùng `Illuminate\Foundation\Testing\RefreshDatabase`; trên connection MySQL, trait này có thể chạy `migrate:fresh`. Lỗi seeder cũng ghi rõ FK trên DB `smart_classroom_monitor`; do đó DB đã bị dùng cho thao tác ghi và có nguy cơ cao đã trải qua destructive migration.

**Tác động:** không thể đảm bảo dữ liệu cũ còn nguyên. Báo cáo không thực hiện query tiếp theo để xác minh vì cần chặn mọi truy cập không chủ ý. Không có kết luận rằng chỉ fixture test bị ảnh hưởng.

**Hành động:** dừng Backend tests, migrations, seeding và mọi thao tác DB. DBA/chủ sở hữu cần kiểm tra backup/PITR và khôi phục nếu cần. Giữ nguyên log/test output hiện có; không chạy test lại để “xác nhận”.

**Phòng ngừa cần làm trước lần test kế tiếp:** tạo DB test riêng với credentials không có quyền vào DB vận hành; ép biến môi trường ở process level trước bootstrap; từ chối khởi động nếu `DB_CONNECTION` không phải SQLite hoặc DB name không nằm trong danh sách allowlist; chạy migration/test chỉ trên clone cô lập. Kiểm tra cấu hình cache Laravel trước test. Không dùng `migrate:fresh` với credentials có quyền trên DB thật.

## 5. Security và data integrity

- Không đọc/hiển thị giá trị bí mật trong `.env`; xác minh `.env` không được Git track và đang bị ignore.
- Không chạy `npm audit fix`, nâng cấp dependency diện rộng, migration hay deploy.
- Phát hiện quan trọng là cô lập test DB không đáng tin; đây là blocker bảo mật vận hành.
- Static audit toàn diện về SQLi, XSS, IDOR, mass assignment, CORS, headers, private channels, file upload và dependency CVE: **chưa hoàn tất**.
- PostgreSQL/Neon compatibility, connection pooling, SSL và transaction behavior: **chưa kiểm chứng**. SQLite tests không chứng minh PostgreSQL compatibility.

## 6. Exam, WebRTC, Reverb và AI

Không thay đổi code nghiệp vụ trong lượt audit này. Không đo autosave/submission latency, concurrent exam load, WebRTC setup/reconnect, Reverb channel/reconnect, MediaPipe inference CPU/RAM hoặc cleanup tài nguyên. TURN production, NAT/CGNAT connectivity và giám sát trên 30–50 sinh viên đồng thời đều **NOT VERIFIED**.

## 7. Deployment readiness

| Nền tảng | Trạng thái | Việc cần xác minh |
|---|---|---|
| Vercel | BLOCKED | Build mặc định lỗi EPERM; chưa xác minh env, SPA rewrites, HTTPS/WSS, assets và runtime URL. |
| Render/Docker/Nginx/PHP-FPM | BLOCKED | Không tìm thấy cấu hình triển khai ở vị trí/pattern được rà; chưa build container hoặc kiểm thử health/WebSocket proxy. |
| Neon PostgreSQL | BLOCKED | Không kiểm thử kết nối, SSL, pool, query compatibility hay migrations; không dùng credentials thật. |
| Reverb production | BLOCKED | Chưa có endpoint/credentials; chưa kiểm tra handshake, private channel authorization hoặc reverse proxy. |
| Browser integration | NOT RUN | Không có phiên browser E2E xác thực Admin/Giảng viên/Sinh viên trong lượt này. |

## 8. Performance benchmark

Các metrics sau **NOT MEASURED**: bundle initial/gzip baseline có đối chứng, page load, login latency, API p50/p95, error rate, query count/latency, exam loading, autosave, submission, CPU, RAM, WebSocket connections, WebRTC resources, k6 10/20/30/50 VU. Không suy đoán khả năng tải.

## 9. Test kết quả

- Frontend `npm run test:unit`: **PASS 18/18**.
- Frontend `npm run build`: **FAIL**, Vite EPERM ghi config temp trong `node_modules/.vite-temp`.
- `composer validate --no-check-publish`: **PASS**.
- Backend `php artisan test`: **INVALID / UNSAFE**; 73 pass, 26 fail, chạy trên MySQL `smart_classroom_monitor`; kết quả phải loại khỏi chất lượng release. Một số lỗi gồm test khẳng định SQLite nhưng nhận MySQL, fixtures ID phụ thuộc sequence, FK seeder và log permission.
- PHP syntax toàn bộ source, route-list, Docker build, API smoke, WebSocket smoke, browser E2E: **NOT RUN** sau khi xác định nguy cơ DB.
- `git diff --check`: **PASS**.

## 10. Files đã sửa trong lượt production audit

Không sửa source, database, config runtime hoặc deployment files trong lượt này. Chỉ tạo/cập nhật báo cáo:

- `PRODUCTION_BASELINE_REPORT.md`
- `SMART_CLASSROOM_PRODUCTION_READINESS_REPORT.md`

Các thay đổi typography và nghiệp vụ trước đó trong workspace được giữ nguyên, không được tính là phần tối ưu của lượt này.

## 11. Release gates và mức độ

| Mức | Vấn đề | Trạng thái |
|---|---|---|
| CRITICAL | Test environment kết nối DB vận hành, có khả năng đã chạy `migrate:fresh` | BLOCKER — cần DBA kiểm tra/khôi phục trước tiên |
| HIGH | Backend test suite không cô lập, kết quả không hợp lệ | BLOCKED |
| HIGH | Production build mặc định không chạy do EPERM | BLOCKED |
| HIGH | PostgreSQL/Neon, Render, Vercel, Reverb và browser integration chưa được xác minh | BLOCKED |
| MEDIUM | Không có benchmark chứng minh tải 30–50 sinh viên | NOT MEASURED |
| MEDIUM | Chưa hoàn tất security/static audit toàn hệ thống | NOT COMPLETED |
| LOW | Không có baseline đối chứng bundle/query/latency | NOT MEASURED |

## 12. Rollback / khôi phục

- Không rollback source bằng `git reset` vì workspace có thay đổi người dùng chưa commit.
- Database: DBA/chủ sở hữu cần kiểm tra lịch sử migration, backup snapshot và PITR theo quy trình của DB đang chạy; không chạy migration hoặc restore từ agent. Trước khi restore, giữ lại bản snapshot hiện tại để điều tra nếu có thể.
- Sau khi dữ liệu được xác minh/khôi phục, tạo cấu hình test có DB mới riêng, credentials giới hạn quyền, và guard fail-closed trước khi chạy bất kỳ Laravel Feature Test nào.
- Vite EPERM cần xử lý riêng về quyền/antivirus/lock file trong `node_modules/.vite-temp`; workaround config runner không được coi là PASS cho build mặc định.

## 13. Khuyến nghị commit và checklist triển khai

Chưa khuyến nghị commit/push/deploy. Trước khi release cần: xác minh/khôi phục DB; cô lập và chạy lại Backend tests trên DB test mới; sửa lỗi build mặc định; hoàn tất security audit; kiểm thử PostgreSQL staging; chạy Browser E2E; kiểm thử Vercel/Render/Reverb/WebRTC; benchmark k6 có điều kiện và dữ liệu giả; sau đó rà lại diff/file secrets và tạo release candidate.

**Quyết định cuối:** **NOT READY**. Blocker DB và build cùng các kiểm thử triển khai còn thiếu khiến release chưa đạt điều kiện an toàn.
