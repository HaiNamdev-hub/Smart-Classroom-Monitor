<?php

namespace Tests\Feature;

use App\Models\NguoiDung;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class WebRtcMonitoringSessionResolutionTest extends TestCase
{
    use RefreshDatabase;

    private function createExamFixture(): array
    {
        $now = now('Asia/Ho_Chi_Minh');
        $teacherRoleId = DB::table('vai_tro')->insertGetId([
            'ten_vai_tro' => 'giang_vien',
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $studentRoleId = DB::table('vai_tro')->insertGetId([
            'ten_vai_tro' => 'sinh_vien',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $teacher = NguoiDung::query()->create([
            'ho_ten' => 'Teacher Session',
            'email' => 'teacher-session@example.test',
            'password' => 'secret',
            'vai_tro_id' => $teacherRoleId,
            'trang_thai' => 'hoat_dong',
        ]);
        $student = NguoiDung::query()->create([
            'ho_ten' => 'Student Session',
            'email' => 'student-session@example.test',
            'password' => 'secret',
            'vai_tro_id' => $studentRoleId,
            'trang_thai' => 'hoat_dong',
        ]);

        $facultyId = DB::table('khoa')->insertGetId([
            'ma_khoa' => 'SES-FAC',
            'ten_khoa' => 'Khoa Test',
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $majorId = DB::table('nganh')->insertGetId([
            'khoa_id' => $facultyId,
            'ma_nganh' => 'SES-MAJ',
            'ten_nganh' => 'Nganh Test',
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        DB::table('sinh_vien')->insert([
            'nguoi_dung_id' => $student->id,
            'nganh_id' => $majorId,
            'ma_sinh_vien' => 'SES001',
            'nam_trung_tuyen' => (int) $now->format('Y'),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $classId = DB::table('lop_hoc')->insertGetId([
            'ma_lop' => 'SES-L01',
            'ten_lop' => 'Lop Session',
            'giang_vien_id' => $teacher->id,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        DB::table('thanh_vien_lop')->insert([
            'lop_hoc_id' => $classId,
            'sinh_vien_id' => $student->id,
            'trang_thai' => 'dang_hoc',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $examId = $this->createAssignmentWithQuestion($classId, $teacher->id, 'Bai thi A', $now);
        $otherExamId = $this->createAssignmentWithQuestion($classId, $teacher->id, 'Bai thi B', $now);

        return [$teacher, $student, $classId, $examId, $otherExamId];
    }

    private function createAssignmentWithQuestion(int $classId, int $teacherId, string $title, $now): int
    {
        $examId = DB::table('bai_tap')->insertGetId([
            'lop_hoc_id' => $classId,
            'nguoi_tao_id' => $teacherId,
            'tieu_de' => $title,
            'thoi_gian_bat_dau' => $now->copy()->subMinutes(10),
            'thoi_gian_ket_thuc' => $now->copy()->addHour(),
            'han_nop' => $now->copy()->addHour(),
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $questionId = DB::table('cau_hoi')->insertGetId([
            'bai_tap_id' => $examId,
            'noi_dung' => 'Cau hoi 1',
            'loai_cau_hoi' => 'trac_nghiem',
            'diem' => 10,
            'thu_tu' => 1,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        DB::table('dap_an')->insert([
            'cau_hoi_id' => $questionId,
            'noi_dung' => 'Dap an A',
            'la_dap_an_dung' => true,
            'thu_tu' => 1,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return $examId;
    }

    public function test_start_exam_prioritizes_exam_session_over_class_session(): void
    {
        [$teacher, $student, $classId, $examId] = $this->createExamFixture();

        $examSessionId = DB::table('phien_giam_sat')->insertGetId([
            'lop_hoc_id' => $classId,
            'bai_tap_id' => $examId,
            'nguoi_tao_id' => $teacher->id,
            'ten_phien' => 'Phien rieng bai thi',
            'thoi_gian_bat_dau' => now(),
            'trang_thai' => 'dang_dien_ra',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $classSessionId = DB::table('phien_giam_sat')->insertGetId([
            'lop_hoc_id' => $classId,
            'bai_tap_id' => null,
            'nguoi_tao_id' => $teacher->id,
            'ten_phien' => 'Phien cap lop',
            'thoi_gian_bat_dau' => now(),
            'trang_thai' => 'dang_dien_ra',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->assertGreaterThan($examSessionId, $classSessionId);

        Sanctum::actingAs($student);

        $this->getJson("/api/sinh-vien/bai-kiem-tra/{$examId}")
            ->assertOk()
            ->assertJsonPath('data.phienGiamSat.id', $examSessionId);

        $this->postJson("/api/sinh-vien/bai-kiem-tra/{$examId}/bat-dau", [
            'fullscreen' => true,
            'cameraReady' => true,
        ])->assertCreated()
            ->assertJsonPath('data.phienGiamSat.id', $examSessionId)
            ->assertJsonPath('data.phienGiamSat.trangThai', 'dang_dien_ra');

        $this->getJson("/api/sinh-vien/bai-kiem-tra/{$examId}/trang-thai")
            ->assertOk()
            ->assertJsonPath('data.phienGiamSat.id', $examSessionId);
    }

    public function test_falls_back_to_valid_class_session_and_ignores_other_exam_sessions(): void
    {
        [$teacher, $student, $classId, $examId, $otherExamId] = $this->createExamFixture();

        DB::table('phien_giam_sat')->insert([
            'lop_hoc_id' => $classId,
            'bai_tap_id' => $otherExamId,
            'nguoi_tao_id' => $teacher->id,
            'ten_phien' => 'Phien cua bai thi khac',
            'thoi_gian_bat_dau' => now(),
            'trang_thai' => 'dang_dien_ra',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        Sanctum::actingAs($student);

        // Không được lấy nhầm phiên đang diễn ra của bài thi khác trong cùng lớp.
        $this->getJson("/api/sinh-vien/bai-kiem-tra/{$examId}")
            ->assertOk()
            ->assertJsonPath('data.phienGiamSat', null);

        $this->getJson("/api/sinh-vien/bai-kiem-tra/{$examId}/trang-thai")
            ->assertOk()
            ->assertJsonPath('data.phienGiamSat', null);

        // Khi có phiên cấp lớp hợp lệ (bai_tap_id = null), cả show/bat-dau/trang-thai đều fallback đúng.
        $classSessionId = DB::table('phien_giam_sat')->insertGetId([
            'lop_hoc_id' => $classId,
            'bai_tap_id' => null,
            'nguoi_tao_id' => $teacher->id,
            'ten_phien' => 'Phien cap lop hop le',
            'thoi_gian_bat_dau' => now(),
            'trang_thai' => 'dang_dien_ra',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->getJson("/api/sinh-vien/bai-kiem-tra/{$examId}")
            ->assertOk()
            ->assertJsonPath('data.phienGiamSat.id', $classSessionId);

        $this->postJson("/api/sinh-vien/bai-kiem-tra/{$examId}/bat-dau", [
            'fullscreen' => true,
            'cameraReady' => true,
        ])->assertCreated()
            ->assertJsonPath('data.phienGiamSat.id', $classSessionId);

        $this->getJson("/api/sinh-vien/bai-kiem-tra/{$examId}/trang-thai")
            ->assertOk()
            ->assertJsonPath('data.phienGiamSat.id', $classSessionId);
    }
}
