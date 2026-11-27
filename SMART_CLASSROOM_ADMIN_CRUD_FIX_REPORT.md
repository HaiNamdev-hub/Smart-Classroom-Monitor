# Smart Classroom Monitor — Admin CRUD debug and fix report

Date: 2026-11-26  
Scope: Admin account and class CRUD source review, isolated Laravel regression tests, Frontend build. No deployment API was called and no operational database was modified.

## Summary

Two verified Frontend failure modes were found and corrected:

1. Each page loaded its main list together with reference data using `Promise.all`. A failed roles/departments request on the account page, or lecturer-options request on the class page, rejected the group and rendered the global error state. This could hide a successfully loaded account/class list and make the whole CRUD page appear unavailable.
2. Search, filter, pagination, and post-mutation refresh requests could overlap. Responses were applied in completion order, so an older request could overwrite the current list after a newer filter or CRUD refresh.

These are confirmed defects in the current source. The exact failure seen in the deployed UI cannot be attributed to one of them without its browser Network/Console trace; production was not accessed. The changes ensure reference-data failures are shown as a non-blocking warning and stale list responses are ignored.

## Function status

| Function | Status | Evidence / limitation |
|---|---|---|
| Account list, role/status filters, search, pagination | PASS (API + source) | Admin feature tests and route inspection; no browser click-through available. |
| Create account | PASS (API) | Student account/profile creation, validation, rollback, duplicate MSSV, invalid department, non-student profile-field rejection tested. |
| Edit account/profile | PASS (API) | Profile update, role change/history safety, password update tested. |
| Lock/unlock account | PASS (API) | Added test verifies lock status, token revocation and unlock status. |
| Delete account | PASS (API) | Unreferenced account can be deleted; account with historical dependencies is refused. |
| Class list, lecturer filter, search, pagination | PARTIAL (API + source) | Added test verifies search and lecturer filter; pagination is source-reviewed but not separately asserted; no browser click-through available. |
| Create/edit class and assign/transfer lecturer | PASS (API) | Added test covers create, edit, valid lecturer transfer, invalid student assignment, duplicate class code. Separate tests cover blocked unsafe transfers and preserved membership. |
| Delete class | PASS (API) | Empty class deletion and refusal when dependent exam history exists tested. |
| Actual browser CRUD E2E | BLOCKED | No Chrome, Edge, Chromium, Playwright, or Puppeteer is installed in this environment. No screenshots, console trace, or browser Network capture were produced. |
| Deployment compatibility / PostgreSQL | NOT TESTED | No safe staging credentials/session were available. No request was sent to Vercel, Render, or Neon. SQLite feature tests do not prove PostgreSQL behavior. |

## Root cause and changes

### Frontend

- `fe/src/components/Admin/QLNguoiDung/index.vue`
  - Initial loading now settles the account list independently from role/department options. Failure of reference data no longer hides the list.
  - Shows a visible warning when role or department options cannot be loaded. Saving is guarded when the required option data is absent.
  - Adds monotonically increasing request IDs for user-list requests. Only the newest response may update list, error, or loading state; unmount invalidates pending work.
- `fe/src/components/Admin/QLLopHoc/index.vue`
  - Initial loading now settles the class list independently from lecturer options. A lecturer-options failure no longer hides a successful class list.
  - Shows a warning that create/edit requires lecturer options.
  - Adds the same latest-request guard for search/filter/page/CRUD refreshes and invalidates pending work on unmount.

### Backend and API contract

No Backend implementation change was needed for this task. Frontend calls match the current Laravel routes and response shapes:

| Purpose | Request |
|---|---|
| Account list | `GET /api/admin/nguoi-dung?page=&search=&vai_tro_id=&trang_thai=` |
| Roles / departments | `GET /api/admin/vai-tro`, `GET /api/admin/nganh` |
| Create / edit / delete account | `POST /api/admin/nguoi-dung/them-nguoi-dung`, `POST /api/admin/nguoi-dung/sua-nguoi-dung/{id}`, `POST /api/admin/nguoi-dung/xoa-nguoi-dung/{id}` |
| Class list / lecturers | `GET /api/admin/lop-hoc?page=&search=&giang_vien_id=`, `GET /api/admin/lop-hoc/giang-vien` |
| Create / edit / delete class | `POST /api/admin/lop-hoc/them-lop-hoc`, `POST /api/admin/lop-hoc/sua-lop-hoc/{id}`, `POST /api/admin/lop-hoc/xoa-lop-hoc/{id}` |

Axios uses `/api` as base URL and attaches the stored Bearer token. These routes remain inside the existing authenticated/Admin middleware group. The edit and create forms use POST as defined by Laravel. Validation errors (422), permission errors (403), missing rows (404), and backend failures are presented through `apiError` or the existing form/list error states.

Existing protections remain: student profile creation/update is transactional; account deletion refuses dependent records; class deletion refuses memberships, assignments, and monitoring sessions; lecturer changes are blocked while a session/exam/incomplete attempt depends on the current assignment. `sinh_vien.nguoi_dung_id` maps profiles to account IDs; this work did not alter historical foreign keys or ID mappings.

## Test results

All Laravel Feature tests use the SQLite `:memory:` configuration from `be/phpunit.xml`; this run did not write to the configured MySQL database.

| Check | Result |
|---|---|
| `php artisan test --filter=AdminSafetyTest` | PASS — 23 tests (focused class rerun before final suite) |
| Full `php artisan test` after the changes | PASS — 94 tests, 896 assertions |
| `npm run test:unit` | PASS — 18 tests |
| Vite build with isolated output and config-loader workaround | PASS — 181 modules; output in OS Temp |
| Plain `npm run build` | FAIL due environment permissions: Vite cannot write `fe/node_modules/.vite-temp/vite.config...mjs` (`EPERM`) |
| Relevant PHP syntax | PASS — `NguoiDungController.php`, `LopHocController.php`, `routes/api.php` |
| `php artisan route:list --path=admin` | PASS — 20 routes listed; account/class URLs and methods match Frontend |
| `git diff --check` | PASS; Git reports existing CRLF/LF normalization warnings only |

The workaround build command was `node ./node_modules/vite/bin/vite.js build --configLoader runner --outDir <OS Temp>/scm-admin-crud-build-final --emptyOutDir`. The 18 Frontend unit tests are project-level service tests; they do not mount these Vue pages, so the list-race behavior still needs browser/manual verification.

## Browser reproduction checklist (still required)

On an isolated local or staging environment with synthetic accounts only:

1. Sign in as an Admin and capture Network + Console.
2. On Account Management, list, search by name/email/MSSV, apply role/status filters, change pages, create a non-student and student, edit each, lock/unlock, change password, then refresh and verify persisted values.
3. Verify deleting an unreferenced test account succeeds, while deleting an account with history is refused without removing its records.
4. On Class Management, list/search/filter/page, create a test class, assign and transfer a valid lecturer, edit metadata, refresh, and delete only an empty test class.
5. Verify invalid lecturer, duplicate class code, active session/exam, incomplete attempt, and class-with-members/dependencies receive clear errors and preserve database records.
6. For each request verify the exact `/api/...` URL, method, Bearer header (do not copy the token into reports), status, sanitized payload, response JSON, and that only one request was sent per action.

Screenshots and browser evidence are intentionally absent because the runner has no browser automation. API Feature tests are not represented as equivalent browser tests.

## Database / deployment safety

- No migration was created or executed.
- No real or production database was changed.
- No deployment endpoint, account, or real user record was used.
- PostgreSQL compatibility remains unverified. Run the route/API CRUD matrix on a disposable PostgreSQL staging database before deployment; pay special attention to transactional behavior and row-lock semantics for lecturer transfer.

## Rollback and release readiness

Rollback only the new request-sequencing, warning, and related test hunks in the two Vue components and `AdminSafetyTest.php`; do not restore whole files because the worktree already contains unrelated uncommitted work. No data rollback is required.

**Deployment readiness: NOT READY for a claim of fully verified CRUD.** Source defects are fixed and backend API regression tests pass, but actual browser interaction and PostgreSQL staging remain unverified. The default build command also remains blocked by the local Vite temp-directory permission issue, although the isolated-output build succeeds.
