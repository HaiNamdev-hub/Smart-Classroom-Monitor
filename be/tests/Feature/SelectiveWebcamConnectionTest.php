<?php

namespace Tests\Feature;

use App\Events\WebRtcSignalEvent;
use App\Models\NguoiDung;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SelectiveWebcamConnectionTest extends TestCase
{
    use RefreshDatabase;

    private function createFixture(string $mode = 'ONLINE_CAMERA_REQUIRED'): array
    {
        $now = now();
        $roleGv = DB::table('vai_tro')->insertGetId([
            'ten_vai_tro' => 'giang_vien',
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $roleSv = DB::table('vai_tro')->insertGetId([
            'ten_vai_tro' => 'sinh_vien',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $teacherId = DB::table('nguoi_dung')->insertGetId([
            'ho_ten' => 'GV Selective',
            'email' => 'gv-sel@example.test',
            'password' => 'secret',
            'vai_tro_id' => $roleGv,
            'trang_thai' => 'hoat_dong',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $sv1UserId = DB::table('nguoi_dung')->insertGetId([
            'ho_ten' => 'SV Ready',
            'email' => 'sv1-sel@example.test',
            'password' => 'secret',
            'vai_tro_id' => $roleSv,
            'trang_thai' => 'hoat_dong',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $sv2UserId = DB::table('nguoi_dung')->insertGetId([
            'ho_ten' => 'SV Waiting',
            'email' => 'sv2-sel@example.test',
            'password' => 'secret',
            'vai_tro_id' => $roleSv,
            'trang_thai' => 'hoat_dong',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $khoaId = DB::table('khoa')->insertGetId([
            'ma_khoa' => 'SEL-K',
            'ten_khoa' => 'Khoa Selective',
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $nganhId = DB::table('nganh')->insertGetId([
            'khoa_id' => $khoaId,
            'ma_nganh' => 'SEL-N',
            'ten_nganh' => 'Nganh Selective',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $sv1ProfileId = DB::table('sinh_vien')->insertGetId([
            'nguoi_dung_id' => $sv1UserId,
            'nganh_id' => $nganhId,
            'ma_sinh_vien' => 'SEL001',
            'nam_trung_tuyen' => 2025,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $sv2ProfileId = DB::table('sinh_vien')->insertGetId([
            'nguoi_dung_id' => $sv2UserId,
            'nganh_id' => $nganhId,
            'ma_sinh_vien' => 'SEL002',
            'nam_trung_tuyen' => 2025,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $lopId = DB::table('lop_hoc')->insertGetId([
            'ma_lop' => 'SEL-CLASS',
            'ten_lop' => 'Lop Selective',
            'giang_vien_id' => $teacherId,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('thanh_vien_lop')->insert([
            ['lop_hoc_id' => $lopId, 'sinh_vien_id' => $sv1UserId, 'trang_thai' => 'dang_hoc', 'created_at' => $now, 'updated_at' => $now],
            ['lop_hoc_id' => $lopId, 'sinh_vien_id' => $sv2UserId, 'trang_thai' => 'dang_hoc', 'created_at' => $now, 'updated_at' => $now],
        ]);

        $baiTapId = DB::table('bai_tap')->insertGetId([
            'lop_hoc_id' => $lopId,
            'nguoi_tao_id' => $teacherId,
            'tieu_de' => 'Selective Cam Test',
            'thoi_gian_bat_dau' => $now->copy()->subMinutes(10),
            'thoi_gian_ket_thuc' => $now->copy()->addHour(),
            'han_nop' => $now->copy()->addHour(),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('bai_tap_hinh_thuc_kiem_tra')->insert([
            'bai_tap_id' => $baiTapId,
            'hinh_thuc' => $mode,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $phienId = DB::table('phien_giam_sat')->insertGetId([
            'lop_hoc_id' => $lopId,
            'bai_tap_id' => $baiTapId,
            'nguoi_tao_id' => $teacherId,
            'ten_phien' => 'Phien Selective',
            'thoi_gian_bat_dau' => $now->copy()->subMinutes(5),
            'trang_thai' => 'dang_dien_ra',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return [$teacherId, $sv1UserId, $sv1ProfileId, $sv2UserId, $sv2ProfileId, $baiTapId, $phienId];
    }

    public function test_chi_tiet_phien_reports_ready_only_for_started_student_with_camera_ready_and_clears_on_stop_or_submit(): void
    {
        [$teacherId, $sv1UserId, $sv1ProfileId, $sv2UserId, $sv2ProfileId, $baiTapId, $phienId] = $this->createFixture();
        Event::fake([WebRtcSignalEvent::class]);
        $now = now();

        // Chưa ai vào thi -> tất cả waiting, attemptStarted=false
        Sanctum::actingAs(NguoiDung::query()->findOrFail($teacherId));
        $initial = $this->getJson("/api/giang-vien/phien-giam-sat/{$phienId}/chi-tiet")->assertOk()->json('data.students');
        $sv1Row = collect($initial)->firstWhere('sinhVienId', $sv1ProfileId);
        $sv2Row = collect($initial)->firstWhere('sinhVienId', $sv2ProfileId);
        $this->assertFalse($sv1Row['attemptStarted']);
        $this->assertSame('waiting', $sv1Row['trangThaiCamera']);
        $this->assertFalse($sv2Row['attemptStarted']);
        $this->assertSame('waiting', $sv2Row['trangThaiCamera']);

        // Cả SV1 và SV2 vào thi, nhưng chỉ SV1 gửi camera_ready (TC02, TC04, TC06)
        DB::table('bai_kiem_tra_luot_lam')->insert([
            ['bai_tap_id' => $baiTapId, 'sinh_vien_id' => $sv1ProfileId, 'bat_dau_luc' => $now, 'created_at' => $now, 'updated_at' => $now],
            ['bai_tap_id' => $baiTapId, 'sinh_vien_id' => $sv2ProfileId, 'bat_dau_luc' => $now, 'created_at' => $now, 'updated_at' => $now],
        ]);

        Sanctum::actingAs(NguoiDung::query()->findOrFail($sv1UserId));
        $this->postJson('/api/webrtc/signal', [
            'phienId' => $phienId,
            'sinhVienId' => $sv1ProfileId,
            'type' => 'camera_ready',
            'data' => null,
        ])->assertOk();

        Sanctum::actingAs(NguoiDung::query()->findOrFail($teacherId));
        $afterReady = $this->getJson("/api/giang-vien/phien-giam-sat/{$phienId}/chi-tiet")->assertOk()->json('data.students');
        $sv1Ready = collect($afterReady)->firstWhere('sinhVienId', $sv1ProfileId);
        $sv2Waiting = collect($afterReady)->firstWhere('sinhVienId', $sv2ProfileId);
        $this->assertTrue($sv1Ready['attemptStarted']);
        $this->assertSame('ready', $sv1Ready['trangThaiCamera']);
        $this->assertTrue($sv2Waiting['attemptStarted']);
        $this->assertSame('waiting', $sv2Waiting['trangThaiCamera']);

        // SV1 nộp bài -> ngay lập tức trả stopped (TC05)
        DB::table('bai_nop')->insert([
            'bai_tap_id' => $baiTapId,
            'sinh_vien_id' => $sv1UserId,
            'ten_file' => 'bai-lam-truc-tuyen',
            'duong_dan' => '',
            'loai_file' => 'online_exam',
            'trang_thai' => 'da_nop',
            'thoi_gian_nop' => $now,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $afterSubmit = $this->getJson("/api/giang-vien/phien-giam-sat/{$phienId}/chi-tiet")->assertOk()->json('data.students');
        $sv1Submitted = collect($afterSubmit)->firstWhere('sinhVienId', $sv1ProfileId);
        $this->assertTrue($sv1Submitted['daNopBai']);
        $this->assertSame('stopped', $sv1Submitted['trangThaiCamera']);
    }

    public function test_hybrid_mode_marks_lab_pc_not_required_and_laptop_selective(): void
    {
        [$teacherId, $sv1UserId, $sv1ProfileId, $sv2UserId, $sv2ProfileId, $baiTapId, $phienId] = $this->createFixture('HYBRID_PC_LAPTOP');
        $now = now();

        DB::table('bai_kiem_tra_lua_chon_thiet_bi')->insert([
            ['bai_tap_id' => $baiTapId, 'sinh_vien_id' => $sv1ProfileId, 'loai_thiet_bi' => 'LAPTOP', 'created_at' => $now, 'updated_at' => $now],
            ['bai_tap_id' => $baiTapId, 'sinh_vien_id' => $sv2ProfileId, 'loai_thiet_bi' => 'LAB_PC', 'created_at' => $now, 'updated_at' => $now],
        ]);

        Sanctum::actingAs(NguoiDung::query()->findOrFail($teacherId));
        $students = $this->getJson("/api/giang-vien/phien-giam-sat/{$phienId}/chi-tiet")->assertOk()->json('data.students');
        $laptop = collect($students)->firstWhere('sinhVienId', $sv1ProfileId);
        $pc = collect($students)->firstWhere('sinhVienId', $sv2ProfileId);

        $this->assertTrue($laptop['yeuCauCamera']);
        $this->assertSame('waiting', $laptop['trangThaiCamera']);
        $this->assertFalse($pc['yeuCauCamera']);
        $this->assertSame('not_required', $pc['trangThaiCamera']);
    }
}
