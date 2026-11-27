<?php

namespace Tests\Feature;

use App\Models\NguoiDung;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Artisan;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminSafetyTest extends TestCase
{
    use RefreshDatabase;

    public function test_admin_api_requires_an_active_admin_role_on_the_server(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin');
        $teacherId = $this->user('giang_vien', 'teacher');
        $studentId = $this->user('sinh_vien', 'student');

        $this->getJson('/api/admin/nguoi-dung')->assertUnauthorized();

        Sanctum::actingAs(NguoiDung::findOrFail($teacherId));
        $this->getJson('/api/admin/nguoi-dung')->assertForbidden();

        Sanctum::actingAs(NguoiDung::findOrFail($studentId));
        $this->getJson('/api/admin/nguoi-dung')->assertForbidden();

        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $this->getJson('/api/admin/nguoi-dung')->assertOk();
    }

    public function test_admin_cannot_delete_student_account_and_cascade_attempt_history(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin');
        $teacherId = $this->user('giang_vien', 'teacher');
        $studentUserId = $this->user('sinh_vien', 'student');

        $facultyId = DB::table('khoa')->insertGetId([
            'ma_khoa' => 'F-ADMIN-TEST',
            'ten_khoa' => 'Test faculty',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $departmentId = DB::table('nganh')->insertGetId([
            'khoa_id' => $facultyId,
            'ma_nganh' => 'D-ADMIN-TEST',
            'ten_nganh' => 'Test department',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $studentProfileId = DB::table('sinh_vien')->insertGetId([
            'nguoi_dung_id' => $studentUserId,
            'nganh_id' => $departmentId,
            'ma_sinh_vien' => 'SV-ADMIN-TEST',
            'nam_trung_tuyen' => 2026,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $classId = $this->classroom($teacherId, 'ADMIN-HISTORY');
        $examId = $this->exam($teacherId, $classId);
        $attemptId = DB::table('bai_kiem_tra_luot_lam')->insertGetId([
            'bai_tap_id' => $examId,
            'sinh_vien_id' => $studentProfileId,
            'bat_dau_luc' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $this->postJson("/api/admin/nguoi-dung/xoa-nguoi-dung/{$studentUserId}")
            ->assertUnprocessable();

        $this->assertDatabaseHas('nguoi_dung', ['id' => $studentUserId]);
        $this->assertDatabaseHas('sinh_vien', ['id' => $studentProfileId]);
        $this->assertDatabaseHas('bai_kiem_tra_luot_lam', [
            'id' => $attemptId,
            'sinh_vien_id' => $studentProfileId,
        ]);
    }

    public function test_admin_cannot_delete_class_while_exam_history_depends_on_it(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin');
        $teacherId = $this->user('giang_vien', 'teacher');
        $classId = $this->classroom($teacherId, 'ADMIN-EXAM');
        $examId = $this->exam($teacherId, $classId);

        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $this->postJson("/api/admin/lop-hoc/xoa-lop-hoc/{$classId}")
            ->assertUnprocessable();

        $this->assertDatabaseHas('lop_hoc', ['id' => $classId]);
        $this->assertDatabaseHas('bai_tap', ['id' => $examId, 'lop_hoc_id' => $classId]);
    }

    public function test_admin_can_delete_unreferenced_account_and_empty_class(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin');
        $teacherId = $this->user('giang_vien', 'teacher');
        $unusedUserId = $this->user('sinh_vien', 'unused');
        $emptyClassId = $this->classroom($teacherId, 'ADMIN-EMPTY');

        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $this->postJson("/api/admin/nguoi-dung/xoa-nguoi-dung/{$unusedUserId}")->assertOk();
        $this->postJson("/api/admin/lop-hoc/xoa-lop-hoc/{$emptyClassId}")->assertOk();

        $this->assertDatabaseMissing('nguoi_dung', ['id' => $unusedUserId]);
        $this->assertDatabaseMissing('lop_hoc', ['id' => $emptyClassId]);
    }

    public function test_admin_creates_student_account_and_profile_atomically(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-create-student');
        $this->user('sinh_vien', 'role-create-student');
        $studentRoleId = DB::table('vai_tro')->where('ten_vai_tro', 'sinh_vien')->value('id');
        [$departmentId] = $this->department('ADMIN-CREATE');

        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $response = $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', [
            'ho_ten' => 'New Student', 'email' => 'new-student@example.test', 'password' => 'test-password-123',
            'vai_tro_id' => $studentRoleId, 'trang_thai' => 'hoat_dong', 'ma_sinh_vien' => 'SV-NEW-01',
            'nganh_id' => $departmentId, 'nam_trung_tuyen' => 2026,
        ])->assertCreated();

        $userId = $response->json('data.id');
        $this->assertDatabaseHas('nguoi_dung', ['id' => $userId, 'email' => 'new-student@example.test']);
        $this->assertDatabaseHas('sinh_vien', ['nguoi_dung_id' => $userId, 'ma_sinh_vien' => 'SV-NEW-01', 'nganh_id' => $departmentId]);
        $this->assertArrayNotHasKey('password', $response->json('data'));
    }

    public function test_student_account_creation_rolls_back_when_profile_insert_fails(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-profile-rollback');
        $this->user('sinh_vien', 'role-profile-rollback');
        $studentRoleId = $this->roleId('sinh_vien');
        [$departmentId] = $this->department('ADMIN-PROFILE-ROLLBACK');
        $this->assertSame('sqlite', DB::connection()->getDriverName());
        DB::statement("CREATE TRIGGER force_student_profile_failure BEFORE INSERT ON sinh_vien BEGIN SELECT RAISE(ABORT, 'forced profile failure'); END");
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $this->withoutExceptionHandling();
        $caught = false;
        try {
            $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', [
                'ho_ten' => 'Rollback Student', 'email' => 'rollback-student@example.test', 'password' => 'test-password-123',
                'vai_tro_id' => $studentRoleId, 'trang_thai' => 'hoat_dong', 'ma_sinh_vien' => 'SV-ROLLBACK',
                'nganh_id' => $departmentId, 'nam_trung_tuyen' => 2026,
            ]);
        } catch (QueryException) {
            $caught = true;
        }

        $this->assertTrue($caught);
        $this->assertDatabaseMissing('nguoi_dung', ['email' => 'rollback-student@example.test']);
        $this->assertDatabaseMissing('sinh_vien', ['ma_sinh_vien' => 'SV-ROLLBACK']);
    }

    public function test_student_account_validation_prevents_orphan_and_duplicate_student_number(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-student-validation');
        $this->user('sinh_vien', 'role-student-validation');
        $studentRoleId = DB::table('vai_tro')->where('ten_vai_tro', 'sinh_vien')->value('id');
        [$departmentId] = $this->department('ADMIN-VALIDATE');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $payload = ['ho_ten' => 'Student', 'email' => 'student-required@example.test', 'password' => 'test-password-123', 'vai_tro_id' => $studentRoleId, 'trang_thai' => 'hoat_dong'];
        $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', $payload)->assertUnprocessable()->assertJsonValidationErrors(['ma_sinh_vien', 'nganh_id', 'nam_trung_tuyen']);
        $this->assertDatabaseMissing('nguoi_dung', ['email' => 'student-required@example.test']);

        $payload += ['ma_sinh_vien' => 'SV-DUP', 'nganh_id' => $departmentId, 'nam_trung_tuyen' => 2026];
        $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', $payload)->assertCreated();
        $payload['email'] = 'student-duplicate@example.test';
        $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', $payload)->assertUnprocessable()->assertJsonValidationErrors(['ma_sinh_vien']);
        $this->assertDatabaseMissing('nguoi_dung', ['email' => 'student-duplicate@example.test']);
    }

    public function test_student_profile_can_be_updated_and_role_change_preserves_profile_history(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-update-student');
        $studentId = $this->user('sinh_vien', 'student-update');
        $teacherId = $this->user('giang_vien', 'teacher-update');
        [$departmentId] = $this->department('ADMIN-UPDATE');
        $profileId = DB::table('sinh_vien')->insertGetId(['nguoi_dung_id' => $studentId, 'nganh_id' => $departmentId, 'ma_sinh_vien' => 'SV-UPDATE', 'nam_trung_tuyen' => 2025, 'created_at' => now(), 'updated_at' => now()]);
        $classId = $this->classroom($teacherId, 'ADMIN-UPDATE');
        $examId = $this->exam($teacherId, $classId);
        DB::table('bai_kiem_tra_luot_lam')->insert(['bai_tap_id' => $examId, 'sinh_vien_id' => $profileId, 'bat_dau_luc' => now(), 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->postJson("/api/admin/nguoi-dung/sua-nguoi-dung/{$studentId}", [
            'ho_ten' => 'Updated Student', 'email' => 'student-update@example.test', 'vai_tro_id' => DB::table('vai_tro')->where('ten_vai_tro', 'sinh_vien')->value('id'), 'trang_thai' => 'hoat_dong', 'ma_sinh_vien' => 'SV-UPDATE-2', 'nganh_id' => $departmentId, 'nam_trung_tuyen' => 2026,
        ])->assertOk();
        $this->assertDatabaseHas('sinh_vien', ['nguoi_dung_id' => $studentId, 'ma_sinh_vien' => 'SV-UPDATE-2']);

        $teacherRoleId = DB::table('vai_tro')->where('ten_vai_tro', 'giang_vien')->value('id');
        $this->postJson("/api/admin/nguoi-dung/sua-nguoi-dung/{$studentId}", [
            'ho_ten' => 'Updated Student', 'email' => 'student-update@example.test', 'vai_tro_id' => $teacherRoleId, 'trang_thai' => 'hoat_dong',
        ])->assertUnprocessable();
        $this->assertDatabaseHas('sinh_vien', ['nguoi_dung_id' => $studentId, 'ma_sinh_vien' => 'SV-UPDATE-2']);
        $this->assertDatabaseHas('nguoi_dung', ['id' => $studentId, 'vai_tro_id' => DB::table('vai_tro')->where('ten_vai_tro', 'sinh_vien')->value('id')]);
    }

    public function test_dashboard_returns_separate_source_counts_and_admin_only(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-dashboard');
        $teacherId = $this->user('giang_vien', 'teacher-dashboard');
        $studentId = $this->user('sinh_vien', 'student-dashboard');
        [$departmentId, $facultyId] = $this->department('ADMIN-DASH');
        $studentProfileId = DB::table('sinh_vien')->insertGetId(['nguoi_dung_id' => $studentId, 'nganh_id' => $departmentId, 'ma_sinh_vien' => 'SV-DASH', 'nam_trung_tuyen' => 2026, 'created_at' => now(), 'updated_at' => now()]);
        $classId = $this->classroom($teacherId, 'ADMIN-DASH');
        $examId = $this->exam($teacherId, $classId);
        DB::table('bai_nop')->insert(['bai_tap_id' => $examId, 'sinh_vien_id' => $studentId, 'ten_file' => 'a.pdf', 'duong_dan' => 'test/a.pdf', 'thoi_gian_nop' => now(), 'trang_thai' => 'dung_han', 'created_at' => now(), 'updated_at' => now()]);
        DB::table('canh_bao_camera')->insert(['bai_tap_id' => $examId, 'sinh_vien_id' => $studentId, 'event_id' => (string) \Illuminate\Support\Str::uuid(), 'loai_canh_bao' => 'phone', 'created_at' => now(), 'updated_at' => now()]);
        DB::table('su_kien_bao_ve_bai_kiem_tra')->insert(['event_id' => (string) \Illuminate\Support\Str::uuid(), 'bai_tap_id' => $examId, 'sinh_vien_id' => $studentProfileId, 'loai_su_kien' => 'SCREENSHOT_SHORTCUT_DETECTED', 'thoi_gian_su_kien' => now(), 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $response = $this->getJson('/api/admin/trang-chu/get-data')->assertOk();
        $this->assertSame(1, $response->json('thong_ke.sinh_vien'));
        $this->assertSame(1, $response->json('thong_ke.bai_nop'));
        $this->assertSame(1, $response->json('thong_ke.canh_bao_camera'));
        $this->assertSame(1, $response->json('thong_ke.su_kien_bao_ve'));
        $this->assertSame(1, $response->json('thong_ke.khoa'));
        $this->assertSame(1, $response->json('thong_ke.nganh'));
        $this->assertSame(1, (int) $response->json('sinh_vien_theo_khoa.0.sinh_vien_count'));
        $this->assertSame(1, (int) $response->json('sinh_vien_theo_nganh.0.sinh_vien_count'));
        $this->assertSame(0, $response->json('thong_ke.canh_bao_chua_xu_ly'));
    }

    public function test_role_change_preserves_even_an_empty_student_profile(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-empty-profile-role');
        $studentId = $this->user('sinh_vien', 'student-empty-profile-role');
        [$departmentId] = $this->department('ADMIN-EMPTY-PROFILE');
        DB::table('sinh_vien')->insert(['nguoi_dung_id' => $studentId, 'nganh_id' => $departmentId, 'ma_sinh_vien' => 'SV-EMPTY-PROFILE', 'nam_trung_tuyen' => 2026, 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $teacherRoleId = $this->roleId('giang_vien');
        $student = NguoiDung::findOrFail($studentId);
        $this->postJson("/api/admin/nguoi-dung/sua-nguoi-dung/{$studentId}", ['ho_ten' => $student->ho_ten, 'email' => $student->email, 'vai_tro_id' => $teacherRoleId, 'trang_thai' => 'hoat_dong'])->assertOk();
        $this->assertDatabaseHas('sinh_vien', ['nguoi_dung_id' => $studentId, 'ma_sinh_vien' => 'SV-EMPTY-PROFILE']);
        $this->assertDatabaseHas('nguoi_dung', ['id' => $studentId, 'vai_tro_id' => $teacherRoleId]);
    }

    public function test_class_teacher_transfer_is_blocked_during_live_monitoring_or_unsubmitted_attempt(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-transfer');
        $teacherOne = $this->user('giang_vien', 'teacher-one');
        $teacherTwo = $this->user('giang_vien', 'teacher-two');
        $studentId = $this->user('sinh_vien', 'student-transfer');
        [$departmentId] = $this->department('ADMIN-TRANSFER');
        $profileId = DB::table('sinh_vien')->insertGetId(['nguoi_dung_id' => $studentId, 'nganh_id' => $departmentId, 'ma_sinh_vien' => 'SV-TRANSFER', 'nam_trung_tuyen' => 2026, 'created_at' => now(), 'updated_at' => now()]);
        $classId = $this->classroom($teacherOne, 'ADMIN-TRANSFER');
        $examId = $this->exam($teacherOne, $classId);
        DB::table('phien_giam_sat')->insert(['lop_hoc_id' => $classId, 'bai_tap_id' => $examId, 'nguoi_tao_id' => $teacherOne, 'ten_phien' => 'active', 'thoi_gian_bat_dau' => now()->subMinute(), 'trang_thai' => 'dang_dien_ra', 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));
        $payload = ['ma_lop' => 'ADMIN-TRANSFER', 'ten_lop' => 'Admin safety test', 'giang_vien_id' => $teacherTwo, 'mo_ta' => null];
        $this->postJson("/api/admin/lop-hoc/sua-lop-hoc/{$classId}", $payload)->assertStatus(409);
        $this->assertDatabaseHas('lop_hoc', ['id' => $classId, 'giang_vien_id' => $teacherOne]);
    }

    private function user(string $roleName, string $prefix): int
    {
        $roleId = DB::table('vai_tro')->where('ten_vai_tro', $roleName)->value('id');
        $roleId ??= DB::table('vai_tro')->insertGetId([
            'ten_vai_tro' => $roleName,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return (int) DB::table('nguoi_dung')->insertGetId([
            'ho_ten' => ucfirst($prefix),
            'email' => $prefix . '-' . uniqid() . '@example.test',
            'password' => bcrypt('test-password'),
            'vai_tro_id' => $roleId,
            'trang_thai' => 'hoat_dong',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function classroom(int $teacherId, string $code): int
    {
        return (int) DB::table('lop_hoc')->insertGetId([
            'ma_lop' => $code,
            'ten_lop' => 'Admin safety test',
            'giang_vien_id' => $teacherId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_class_teacher_transfer_is_blocked_for_unsubmitted_attempt_with_profile_fk_mapping(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-attempt-transfer');
        $teacherOne = $this->user('giang_vien', 'teacher-attempt-one');
        $teacherTwo = $this->user('giang_vien', 'teacher-attempt-two');
        $studentId = $this->user('sinh_vien', 'student-attempt-transfer');
        [$departmentId] = $this->department('ADMIN-ATTEMPT');
        $profileId = DB::table('sinh_vien')->insertGetId(['nguoi_dung_id' => $studentId, 'nganh_id' => $departmentId, 'ma_sinh_vien' => 'SV-ATTEMPT', 'nam_trung_tuyen' => 2026, 'created_at' => now(), 'updated_at' => now()]);
        $classId = $this->classroom($teacherOne, 'ADMIN-ATTEMPT');
        $examId = $this->exam($teacherOne, $classId);
        DB::table('bai_kiem_tra_luot_lam')->insert(['bai_tap_id' => $examId, 'sinh_vien_id' => $profileId, 'bat_dau_luc' => now(), 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->postJson("/api/admin/lop-hoc/sua-lop-hoc/{$classId}", ['ma_lop' => 'ADMIN-ATTEMPT', 'ten_lop' => 'Admin safety test', 'giang_vien_id' => $teacherTwo, 'mo_ta' => null])->assertStatus(409);
        $this->assertDatabaseHas('lop_hoc', ['id' => $classId, 'giang_vien_id' => $teacherOne]);
    }

    public function test_class_teacher_transfer_is_blocked_while_exam_window_is_active(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-active-exam-transfer');
        $teacherOne = $this->user('giang_vien', 'teacher-active-exam-one');
        $teacherTwo = $this->user('giang_vien', 'teacher-active-exam-two');
        $classId = $this->classroom($teacherOne, 'ADMIN-ACTIVE-EXAM');
        $examId = $this->exam($teacherOne, $classId);
        DB::table('bai_tap')->where('id', $examId)->update(['thoi_gian_bat_dau' => now()->subMinutes(5), 'thoi_gian_ket_thuc' => now()->addHour(), 'han_nop' => now()->addHour()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->postJson("/api/admin/lop-hoc/sua-lop-hoc/{$classId}", ['ma_lop' => 'ADMIN-ACTIVE-EXAM', 'ten_lop' => 'Admin safety test', 'giang_vien_id' => $teacherTwo, 'mo_ta' => null])->assertStatus(409);
        $this->assertDatabaseHas('bai_tap', ['id' => $examId, 'lop_hoc_id' => $classId]);
        $this->assertDatabaseHas('lop_hoc', ['id' => $classId, 'giang_vien_id' => $teacherOne]);
    }

    public function test_student_cannot_read_admin_department_api(): void
    {
        $studentId = $this->user('sinh_vien', 'student-admin-departments');
        Sanctum::actingAs(NguoiDung::findOrFail($studentId));
        $this->getJson('/api/admin/nganh')->assertForbidden();
    }

    public function test_admin_can_manage_faculties_and_departments_without_deleting_dependencies(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-academic-crud');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $faculty = $this->postJson('/api/admin/khoa', ['ma_khoa' => 'ACAD-FAC-1', 'ten_khoa' => 'Khoa Kiểm thử'])->assertCreated();
        $facultyId = (int) $faculty->json('data.id');
        $this->postJson('/api/admin/khoa', ['ma_khoa' => 'ACAD-FAC-1', 'ten_khoa' => 'Trùng mã'])->assertUnprocessable()->assertJsonValidationErrors(['ma_khoa']);
        $this->putJson("/api/admin/khoa/{$facultyId}", ['ma_khoa' => 'ACAD-FAC-1', 'ten_khoa' => 'Khoa đã sửa'])->assertOk();
        $department = $this->postJson('/api/admin/quan-ly-nganh', ['khoa_id' => $facultyId, 'ma_nganh' => 'ACAD-DEPT-1', 'ten_nganh' => 'Ngành kiểm thử'])->assertCreated();
        $departmentId = (int) $department->json('data.id');
        $this->getJson('/api/admin/quan-ly-nganh?khoa_id=' . $facultyId)->assertOk()->assertJsonFragment(['id' => $departmentId]);
        $this->deleteJson("/api/admin/khoa/{$facultyId}")->assertUnprocessable();
        $this->deleteJson("/api/admin/quan-ly-nganh/{$departmentId}")->assertOk();
        $this->deleteJson("/api/admin/khoa/{$facultyId}")->assertOk();
    }

    public function test_student_profile_and_optional_class_memberships_use_account_id_atomically(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-academic-student');
        $teacherId = $this->user('giang_vien', 'teacher-academic-student');
        $this->user('tro_giang', 'id-offset-profile');
        $studentRoleId = $this->roleId('sinh_vien');
        [$departmentId, $facultyId] = $this->department('ACADEMIC-STUDENT');
        $classId = $this->classroom($teacherId, 'ACADEMIC-STUDENT-CLASS');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $response = $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', [
            'ho_ten' => 'Student Profile Offset', 'email' => 'academic-student@example.test', 'password' => 'test-password-123',
            'vai_tro_id' => $studentRoleId, 'trang_thai' => 'hoat_dong', 'ma_sinh_vien' => 'SV-ACADEMIC-1',
            'nganh_id' => $departmentId, 'khoa_id' => $facultyId, 'nam_trung_tuyen' => 2026, 'lop_hoc_ids' => [$classId],
        ])->assertCreated();
        $userId = (int) $response->json('data.id');
        $profileId = (int) DB::table('sinh_vien')->where('nguoi_dung_id', $userId)->value('id');
        $this->assertNotSame($userId, $profileId);
        $this->assertDatabaseHas('thanh_vien_lop', ['lop_hoc_id' => $classId, 'sinh_vien_id' => $userId, 'trang_thai' => 'dang_hoc']);

        $this->postJson("/api/admin/nguoi-dung/sua-nguoi-dung/{$userId}", [
            'ho_ten' => 'Student Profile Offset', 'email' => 'academic-student@example.test', 'vai_tro_id' => $studentRoleId,
            'trang_thai' => 'hoat_dong', 'ma_sinh_vien' => 'SV-ACADEMIC-1', 'nganh_id' => $departmentId, 'khoa_id' => $facultyId,
            'nam_trung_tuyen' => 2026, 'lop_hoc_ids' => [],
        ])->assertOk();
        $this->assertDatabaseHas('thanh_vien_lop', ['lop_hoc_id' => $classId, 'sinh_vien_id' => $userId, 'trang_thai' => 'da_roi_lop']);
        $this->assertDatabaseHas('sinh_vien', ['id' => $profileId, 'nguoi_dung_id' => $userId]);
    }

    public function test_student_creation_rejects_department_from_a_different_faculty_without_partial_rows(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-cross-faculty');
        $studentRoleId = $this->roleId('sinh_vien');
        [$departmentId] = $this->department('CROSS-FACULTY');
        $otherFacultyId = DB::table('khoa')->insertGetId(['ma_khoa' => 'F-CROSS-OTHER', 'ten_khoa' => 'Other faculty', 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', [
            'ho_ten' => 'Cross Faculty Student', 'email' => 'cross-faculty@example.test', 'password' => 'test-password-123',
            'vai_tro_id' => $studentRoleId, 'trang_thai' => 'hoat_dong', 'ma_sinh_vien' => 'SV-CROSS-FACULTY',
            'nganh_id' => $departmentId, 'khoa_id' => $otherFacultyId, 'nam_trung_tuyen' => 2026,
        ])->assertStatus(422);
        $this->assertDatabaseMissing('nguoi_dung', ['email' => 'cross-faculty@example.test']);
        $this->assertDatabaseMissing('sinh_vien', ['ma_sinh_vien' => 'SV-CROSS-FACULTY']);
    }

    public function test_class_membership_admin_api_filters_adds_and_marks_left_without_deleting(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-membership-api');
        $teacherId = $this->user('giang_vien', 'teacher-membership-api');
        $studentId = $this->user('sinh_vien', 'student-membership-api');
        [$departmentId, $facultyId] = $this->department('MEMBERSHIP-API');
        DB::table('sinh_vien')->insert(['nguoi_dung_id' => $studentId, 'nganh_id' => $departmentId, 'ma_sinh_vien' => 'SV-MEMBER-API', 'nam_trung_tuyen' => 2026, 'created_at' => now(), 'updated_at' => now()]);
        $classId = $this->classroom($teacherId, 'MEMBERSHIP-API');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->postJson("/api/admin/lop-hoc/{$classId}/sinh-vien", ['nguoi_dung_id' => $studentId])->assertCreated();
        $this->postJson("/api/admin/lop-hoc/{$classId}/sinh-vien", ['nguoi_dung_id' => $studentId])->assertOk();
        $this->assertSame(1, DB::table('thanh_vien_lop')->where('lop_hoc_id', $classId)->where('sinh_vien_id', $studentId)->count());
        $this->getJson("/api/admin/lop-hoc/{$classId}/sinh-vien?search=SV-MEMBER-API&khoa_id={$facultyId}&nganh_id={$departmentId}&nam_trung_tuyen=2026")->assertOk()->assertJsonPath('members.data.0.sinh_vien_id', 1);
        $this->deleteJson("/api/admin/lop-hoc/{$classId}/sinh-vien/{$studentId}")->assertOk();
        $this->assertDatabaseHas('thanh_vien_lop', ['lop_hoc_id' => $classId, 'sinh_vien_id' => $studentId, 'trang_thai' => 'da_roi_lop']);
    }

    public function test_class_member_removal_is_blocked_during_active_supervision(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-member-active');
        $teacherId = $this->user('giang_vien', 'teacher-member-active');
        $studentId = $this->user('sinh_vien', 'student-member-active');
        [$departmentId] = $this->department('MEMBER-ACTIVE');
        DB::table('sinh_vien')->insert(['nguoi_dung_id' => $studentId, 'nganh_id' => $departmentId, 'ma_sinh_vien' => 'SV-MEMBER-ACTIVE', 'nam_trung_tuyen' => 2026, 'created_at' => now(), 'updated_at' => now()]);
        $classId = $this->classroom($teacherId, 'MEMBER-ACTIVE');
        $examId = $this->exam($teacherId, $classId);
        DB::table('thanh_vien_lop')->insert(['lop_hoc_id' => $classId, 'sinh_vien_id' => $studentId, 'trang_thai' => 'dang_hoc', 'created_at' => now(), 'updated_at' => now()]);
        DB::table('phien_giam_sat')->insert(['lop_hoc_id' => $classId, 'bai_tap_id' => $examId, 'nguoi_tao_id' => $teacherId, 'ten_phien' => 'active member test', 'thoi_gian_bat_dau' => now(), 'trang_thai' => 'dang_dien_ra', 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->deleteJson("/api/admin/lop-hoc/{$classId}/sinh-vien/{$studentId}")->assertStatus(409);
        $this->assertDatabaseHas('thanh_vien_lop', ['lop_hoc_id' => $classId, 'sinh_vien_id' => $studentId, 'trang_thai' => 'dang_hoc']);
    }

    public function test_admin_can_transfer_class_without_active_exam_and_membership_is_preserved(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-transfer-safe');
        $teacherOne = $this->user('giang_vien', 'teacher-safe-one');
        $teacherTwo = $this->user('giang_vien', 'teacher-safe-two');
        $studentId = $this->user('sinh_vien', 'student-safe-transfer');
        $classId = $this->classroom($teacherOne, 'ADMIN-TRANSFER-SAFE');
        DB::table('thanh_vien_lop')->insert(['lop_hoc_id' => $classId, 'sinh_vien_id' => $studentId, 'trang_thai' => 'dang_hoc', 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->postJson("/api/admin/lop-hoc/sua-lop-hoc/{$classId}", ['ma_lop' => 'ADMIN-TRANSFER-SAFE', 'ten_lop' => 'Admin safety test', 'giang_vien_id' => $teacherTwo, 'mo_ta' => null])->assertOk();
        $this->assertDatabaseHas('lop_hoc', ['id' => $classId, 'giang_vien_id' => $teacherTwo]);
        $this->assertDatabaseHas('thanh_vien_lop', ['lop_hoc_id' => $classId, 'sinh_vien_id' => $studentId]);

        Sanctum::actingAs(NguoiDung::findOrFail($teacherOne));
        $this->getJson('/api/giang-vien/lop-hoc')->assertOk()->assertJsonMissing(['id' => $classId]);
        Sanctum::actingAs(NguoiDung::findOrFail($teacherTwo));
        $this->getJson('/api/giang-vien/lop-hoc')->assertOk()->assertJsonFragment(['id' => $classId]);
    }

    public function test_user_search_supports_student_number_and_password_is_never_returned(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-search-mssv');
        $studentUserId = $this->user('sinh_vien', 'student-search-mssv');
        [$departmentId] = $this->department('ADMIN-SEARCH');
        DB::table('sinh_vien')->insert(['nguoi_dung_id' => $studentUserId, 'nganh_id' => $departmentId, 'ma_sinh_vien' => 'SV-SEARCH-77', 'nam_trung_tuyen' => 2026, 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $response = $this->getJson('/api/admin/nguoi-dung?search=SV-SEARCH-77')->assertOk();
        $this->assertSame($studentUserId, $response->json('data.0.id'));
        $this->assertSame('SV-SEARCH-77', $response->json('data.0.sinh_vien.ma_sinh_vien'));
        $this->assertArrayNotHasKey('password', $response->json('data.0'));
    }

    public function test_admin_password_change_revokes_all_target_tokens(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-password-update');
        $targetId = $this->user('tro_giang', 'target-password-update');
        $target = NguoiDung::findOrFail($targetId);
        $target->createToken('first');
        $target->createToken('second');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->postJson("/api/admin/nguoi-dung/sua-nguoi-dung/{$targetId}", ['ho_ten' => 'Target Updated', 'email' => $target->email, 'password' => 'new-test-password-1', 'vai_tro_id' => $target->vai_tro_id, 'trang_thai' => 'hoat_dong'])->assertOk();
        $this->assertDatabaseMissing('personal_access_tokens', ['tokenable_id' => $targetId]);
        $this->assertArrayNotHasKey('password', $this->getJson('/api/admin/nguoi-dung')->assertOk()->json('data.0'));
    }

    public function test_admin_locks_and_unlocks_account_through_the_edit_api(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-lock-toggle');
        $targetId = $this->user('tro_giang', 'target-lock-toggle');
        $target = NguoiDung::findOrFail($targetId);
        $target->createToken('must-be-revoked-on-lock');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $payload = ['ho_ten' => $target->ho_ten, 'email' => $target->email, 'vai_tro_id' => $target->vai_tro_id];
        $this->postJson("/api/admin/nguoi-dung/sua-nguoi-dung/{$targetId}", $payload + ['trang_thai' => 'bi_khoa'])->assertOk();
        $this->assertDatabaseHas('nguoi_dung', ['id' => $targetId, 'trang_thai' => 'bi_khoa']);
        $this->assertDatabaseMissing('personal_access_tokens', ['tokenable_id' => $targetId]);

        $this->postJson("/api/admin/nguoi-dung/sua-nguoi-dung/{$targetId}", $payload + ['trang_thai' => 'hoat_dong'])->assertOk();
        $this->assertDatabaseHas('nguoi_dung', ['id' => $targetId, 'trang_thai' => 'hoat_dong']);
    }

    public function test_admin_creates_and_edits_class_with_validated_lecturer_and_filters_list(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-class-crud');
        $teacherId = $this->user('giang_vien', 'teacher-class-crud');
        $otherTeacherId = $this->user('giang_vien', 'teacher-class-crud-other');
        $studentId = $this->user('sinh_vien', 'not-a-teacher-class-crud');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $create = $this->postJson('/api/admin/lop-hoc/them-lop-hoc', [
            'ma_lop' => 'ADMIN-CRUD-CLASS',
            'ten_lop' => 'CRUD Test Class',
            'giang_vien_id' => $teacherId,
            'mo_ta' => 'before update',
        ])->assertCreated();
        $classId = (int) $create->json('data.id');
        $this->assertDatabaseHas('lop_hoc', ['id' => $classId, 'giang_vien_id' => $teacherId]);

        $this->postJson("/api/admin/lop-hoc/sua-lop-hoc/{$classId}", [
            'ma_lop' => 'ADMIN-CRUD-CLASS',
            'ten_lop' => 'CRUD Test Class Updated',
            'giang_vien_id' => $otherTeacherId,
            'mo_ta' => 'after update',
        ])->assertOk();
        $this->assertDatabaseHas('lop_hoc', ['id' => $classId, 'ten_lop' => 'CRUD Test Class Updated', 'giang_vien_id' => $otherTeacherId]);

        $this->postJson("/api/admin/lop-hoc/sua-lop-hoc/{$classId}", [
            'ma_lop' => 'ADMIN-CRUD-CLASS',
            'ten_lop' => 'Invalid lecturer',
            'giang_vien_id' => $studentId,
            'mo_ta' => null,
        ])->assertUnprocessable();
        $this->postJson('/api/admin/lop-hoc/them-lop-hoc', [
            'ma_lop' => 'ADMIN-CRUD-CLASS',
            'ten_lop' => 'Duplicate class code',
            'giang_vien_id' => $teacherId,
        ])->assertUnprocessable()->assertJsonValidationErrors(['ma_lop']);

        $this->getJson('/api/admin/lop-hoc?search=ADMIN-CRUD-CLASS&giang_vien_id=' . $otherTeacherId)
            ->assertOk()
            ->assertJsonFragment(['id' => $classId, 'ten_lop' => 'CRUD Test Class Updated']);
        $this->getJson('/api/admin/lop-hoc?giang_vien_id=' . $teacherId)
            ->assertOk()
            ->assertJsonMissing(['id' => $classId]);
    }

    public function test_account_list_filters_roles_and_status_and_paginates(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-list-filters');
        $lockedUserId = null;
        for ($index = 0; $index < 12; $index++) {
            $userId = $this->user('giang_vien', 'teacher-list-' . $index);
            if ($index === 0) {
                $lockedUserId = $userId;
                DB::table('nguoi_dung')->where('id', $userId)->update(['trang_thai' => 'bi_khoa']);
            }
        }
        $studentId = $this->user('sinh_vien', 'student-list-filter');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $teacherRoleId = $this->roleId('giang_vien');
        $activeResponse = $this->getJson("/api/admin/nguoi-dung?vai_tro_id={$teacherRoleId}&trang_thai=hoat_dong&page=2")
            ->assertOk()
            ->assertJsonPath('total', 11)
            ->assertJsonPath('current_page', 2);
        $this->assertCount(1, $activeResponse->json('data'));
        $this->assertNotSame($lockedUserId, $activeResponse->json('data.0.id'));

        $lockedResponse = $this->getJson("/api/admin/nguoi-dung?vai_tro_id={$teacherRoleId}&trang_thai=bi_khoa")
            ->assertOk()
            ->assertJsonPath('total', 1);
        $this->assertSame($lockedUserId, $lockedResponse->json('data.0.id'));
        $this->assertDatabaseHas('nguoi_dung', ['id' => $studentId]);
    }

    public function test_integrity_audit_command_is_read_only_and_reports_counts_only(): void
    {
        $this->user('sinh_vien', 'student-audit-count');
        $beforeUsers = DB::table('nguoi_dung')->count();
        $code = Artisan::call('admin:audit-integrity');
        $output = Artisan::output();

        $this->assertSame(0, $code);
        $this->assertStringContainsString('student_accounts_without_profile', $output);
        $this->assertStringNotContainsString('student-audit-count', $output);
        $this->assertSame($beforeUsers, DB::table('nguoi_dung')->count());
    }

    public function test_non_student_account_has_no_profile_and_invalid_department_is_rejected(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-profile-kind');
        $teacherId = $this->user('giang_vien', 'role-profile-kind');
        $studentRoleId = $this->roleId('sinh_vien');
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', ['ho_ten' => 'New Teacher', 'email' => 'new-teacher-profile@example.test', 'password' => 'test-password-123', 'vai_tro_id' => DB::table('nguoi_dung')->where('id', $teacherId)->value('vai_tro_id'), 'trang_thai' => 'hoat_dong', 'ma_sinh_vien' => 'SHOULD-NOT-BE-ACCEPTED'])->assertUnprocessable()->assertJsonValidationErrors(['ma_sinh_vien']);
        $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', ['ho_ten' => 'New Teacher', 'email' => 'new-teacher-profile@example.test', 'password' => 'test-password-123', 'vai_tro_id' => DB::table('nguoi_dung')->where('id', $teacherId)->value('vai_tro_id'), 'trang_thai' => 'hoat_dong'])->assertCreated();
        $this->assertDatabaseMissing('sinh_vien', ['nguoi_dung_id' => DB::table('nguoi_dung')->where('email', 'new-teacher-profile@example.test')->value('id')]);

        [$departmentId] = $this->department('ADMIN-INVALID-DEPT');
        $this->postJson('/api/admin/nguoi-dung/them-nguoi-dung', ['ho_ten' => 'Invalid Department Student', 'email' => 'invalid-department@example.test', 'password' => 'test-password-123', 'vai_tro_id' => $studentRoleId, 'trang_thai' => 'hoat_dong', 'ma_sinh_vien' => 'SV-BAD-DEPT', 'nganh_id' => $departmentId + 10000, 'nam_trung_tuyen' => 2026])->assertUnprocessable()->assertJsonValidationErrors(['nganh_id']);
        $this->assertDatabaseMissing('nguoi_dung', ['email' => 'invalid-department@example.test']);
    }

    public function test_permission_grant_is_idempotent_and_admin_role_is_protected(): void
    {
        $adminId = $this->user('quan_tri_vien', 'admin-permissions');
        $teacherRoleId = $this->roleId('giang_vien');
        $adminRoleId = $this->roleId('quan_tri_vien');
        $featureId = DB::table('chuc_nang')->insertGetId(['ma_chuc_nang' => 'admin-test-' . uniqid(), 'ten_chuc_nang' => 'Admin test', 'trang_thai' => 'hoat_dong', 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs(NguoiDung::findOrFail($adminId));

        $payload = ['vai_tro_id' => $teacherRoleId, 'chuc_nang_id' => $featureId];
        $this->postJson('/api/admin/phan-quyen/chi-tiet-phan-quyen/add-data', $payload)->assertOk();
        $this->postJson('/api/admin/phan-quyen/chi-tiet-phan-quyen/add-data', $payload)->assertOk();
        $this->assertSame(1, DB::table('phan_quyen')->where($payload)->count());
        $this->postJson('/api/admin/phan-quyen/chi-tiet-phan-quyen/add-data', ['vai_tro_id' => $adminRoleId, 'chuc_nang_id' => $featureId])->assertUnprocessable();
        $this->assertDatabaseMissing('phan_quyen', ['vai_tro_id' => $adminRoleId, 'chuc_nang_id' => $featureId]);
    }

    private function department(string $suffix): array
    {
        $facultyId = (int) DB::table('khoa')->insertGetId(['ma_khoa' => 'F-' . $suffix, 'ten_khoa' => 'Test faculty', 'created_at' => now(), 'updated_at' => now()]);
        $departmentId = (int) DB::table('nganh')->insertGetId(['khoa_id' => $facultyId, 'ma_nganh' => 'D-' . $suffix, 'ten_nganh' => 'Test department', 'created_at' => now(), 'updated_at' => now()]);
        return [$departmentId, $facultyId];
    }

    private function roleId(string $roleName): int
    {
        $id = DB::table('vai_tro')->where('ten_vai_tro', $roleName)->value('id');
        return (int) ($id ?? DB::table('vai_tro')->insertGetId(['ten_vai_tro' => $roleName, 'created_at' => now(), 'updated_at' => now()]));
    }

    private function exam(int $teacherId, int $classId): int
    {
        return (int) DB::table('bai_tap')->insertGetId([
            'lop_hoc_id' => $classId,
            'nguoi_tao_id' => $teacherId,
            'tieu_de' => 'Admin safety test exam',
            'thoi_gian_bat_dau' => now()->addHour(),
            'thoi_gian_ket_thuc' => now()->addHours(2),
            'han_nop' => now()->addHours(2),
            'cho_phep_nop_tre' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
