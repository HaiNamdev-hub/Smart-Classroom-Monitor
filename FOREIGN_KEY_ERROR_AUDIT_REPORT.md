# Foreign Key Error Investigation — `hoat_dong`

**Audit date:** 2026-12-03 (Asia/Saigon)  
**Mode:** Read-only. No source files, configuration, or database rows were changed.

## Finding / root cause

The reported payload matches the first fixture in `HoatDongSeeder` exactly, including session name-derived ID 2 and `https://laravel.com/docs`. The seeder resolves a **`SinhVien` profile** by the account email `sv.an@example.com`, then writes `$student->id` into `hoat_dong.sinh_vien_id`. However, the actual foreign key is `hoat_dong.sinh_vien_id → nguoi_dung.id`. In the live database, profile ID 6 belongs to account ID 19; there is no `nguoi_dung.id = 6`. This explains MySQL error 1452 for the supplied `sinh_vien_id=6`.

The `phien_id=2` parent exists. The matching `sv.an@example.com` account (ID 19) is an active member of the class/session 2. This is an identifier-domain mismatch in the seeder fixture, not an absent session or wrong seeder ordering.

**Confidence:** High that the seeder contains the faulty write and that its fixture data matches the reported values. The exact command/process that executed it cannot be proven from source and database state alone; no command history or stack trace for the reported failure was provided.

## Source references

- **Write path:** [`HoatDongSeeder.php`](/F:/Smart%20Classroom%20Monitor/be/database/seeders/HoatDongSeeder.php:13), `HoatDongSeeder::run()`.
  - Lines 17–20 select the session by stable name (`Phien giam sat bai tap Laravel`), not fixed ID.
  - Lines 22–29 select a `SinhVien` profile by related account email `sv.an@example.com`.
  - Lines 31–48 call `HoatDong::updateOrCreate()` with `phien_id => $session->id`, `sinh_vien_id => $student->id`, activity type `website`, and URL `https://laravel.com/docs`. The faulty value is line 37 (`$student->id`). When no matching row exists, `updateOrCreate` attempts an INSERT.
- **Model:** [`HoatDong.php`](/F:/Smart%20Classroom%20Monitor/be/app/Models/HoatDong.php:8); fillable fields allow the values. Its `sinhVien()` relation at lines 22–28 also targets `SinhVien` by default, while the FK stores a `nguoi_dung.id`; this relation is inconsistent with the declared database FK.
- **Constraint source:** [`2026_09_21_000010_create_hoat_dong_table.php`](/F:/Smart%20Classroom%20Monitor/be/database/migrations/2026_09_21_000010_create_hoat_dong_table.php:10), especially line 13: `foreignId('sinh_vien_id')->constrained('nguoi_dung')`.
- **Seeder entry point/order:** [`DatabaseSeeder.php`](/F:/Smart%20Classroom%20Monitor/be/database/seeders/DatabaseSeeder.php:16). It calls role/account seeders first (lines 18–19), student profile creation afterward (line 32), then classes/members (lines 43–44), assignments (lines 55–58), and finally session before activity (lines 69–70). Parent creation order is correct.
- **Generic API controller:** [`HoatDongController.php`](/F:/Smart%20Classroom%20Monitor/be/app/Http/Controllers/HoatDongController.php:9) validates `sinh_vien_id` using `exists:nguoi_dung,id` (line 14), matching the FK. The inspected API routes expose a GET activity report and no POST route for `HoatDongController`; no current business write path matching this URL was found there.
- **Other activity writes:** source search found `HoatDong::updateOrCreate()` in this seeder. Its later fixture loop uses IDs from `ThanhVienLop::pluck('sinh_vien_id')`; the membership FK is to `nguoi_dung.id`, so those values are in the correct ID domain. No `HoatDong::create()` or `DB::table('hoat_dong')->insert()` was found in application code, tests, factories, or other seeders.
- **Search notes:** the exact Laravel docs URL appears in this seeder and the default Laravel `welcome.blade.php` documentation link. No hardcoded activity fixture `sinh_vien_id = 6` or `phien_id = 2` was found. `DatabaseSeederTest` asserts aggregate seed counts, but does not itself insert this URL fixture.

## Read-only database verification

Laravel's existing `be/bootstrap/cache/config.php` was present (last modified 2026-11-27). Its cached default connection is MySQL at `127.0.0.1:3306`, database `smart_classroom_monitor`, username `root`. The `.env` values for driver, host, port, database, and username match those cached values. I did not print or report the password. I used PDO with the cached connection values and issued only `SELECT` and `SHOW` statements; no Artisan command was run. Runtime identity returned database `smart_classroom_monitor`, server hostname `HaiNam`, port `3306`; `@@global.read_only=0`, and `@@session.foreign_key_checks=1`.

| Check | Read-only result |
|---|---|
| `nguoi_dung.id = 6` | No row. |
| `sinh_vien.id = 6` | Exists; maps to `nguoi_dung_id = 19`, role `sinh_vien`. |
| `phien_giam_sat.id = 2` | Exists; name `Phien giam sat bai tap Laravel`, class ID 9, assignment ID 9, status `dang_dien_ra`. |
| Account 19 membership in session 2's class | Exists; `thanh_vien_lop.id=5`, class 9, account ID 19, status `dang_hoc`. |
| Membership using profile ID 6 | No row for session 2's class. |
| Actual FK | `hoat_dong_sinh_vien_id_foreign`: `sinh_vien_id → nguoi_dung.id`, `ON UPDATE CASCADE`, `ON DELETE CASCADE`. `SHOW CREATE TABLE hoat_dong` confirms it. |
| Failed fixture row | No row for `(2, 6, website, https://laravel.com/docs)`. The entire `hoat_dong` table currently has 0 rows. |
| Migration history | Contains both `2026_09_21_000009_create_phien_giam_sat_table` and `2026_09_21_000010_create_hoat_dong_table` in batch 1. |

No backup/baseline was supplied, so this audit cannot establish whether unrelated tables changed before the reported failure. The failed `hoat_dong` insert itself is absent from the current table; this observation does not prove the whole database is unchanged from an earlier point in time.

## Seeder / business-flow conclusion

The exact URL and identifiers are directly represented by `HoatDongSeeder`, and the current database resolves the selected profile to the reported ID 6 while the FK parent ID is 19. Therefore the most likely and strongly evidenced source is `HoatDongSeeder` (invoked directly or through `DatabaseSeeder`), rather than a hardcoded ID, factory, test fixture, or current API write path. The specific command that invoked the seeder is unknown without execution logs/history.

## Minimal proposed correction — not applied

For the first activity fixture, use the account FK value from the selected profile, e.g. `$student->nguoi_dung_id` (or resolve the `NguoiDung` account directly and use its `id`) instead of `$student->id`. Optionally verify that this account belongs to the selected session's class before inserting, following the same membership identity used by the rest of this seeder. Align `HoatDong::sinhVien()` with the real FK target (or make the relation explicitly account-based) if the relation is used. Do not hardcode 19: IDs are environment-specific. No changes have been made pending approval.

## Data risk and safety confirmation

The error is a rejected child insert; InnoDB's FK check prevented that row from being added. The current `hoat_dong` table has zero rows. The MySQL account is not server-level read-only (`@@global.read_only=0`), so the checks were constrained to explicit read-only statements in the audit script. No source code, `.env`, config cache, schema, or database rows were modified. No seed, migration, rollback, reset, or database repair ran. No Git commit/push/deploy occurred. Existing unrelated working-tree changes were left untouched.

**Stopped after diagnosis. Awaiting approval before any fix.**
