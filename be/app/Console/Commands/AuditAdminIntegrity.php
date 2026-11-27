<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/** Read-only integrity counts; never prints personal data or changes rows. */
class AuditAdminIntegrity extends Command
{
    protected $signature = 'admin:audit-integrity';
    protected $description = 'Report read-only Admin/account/class integrity counts';

    public function handle(): int
    {
        $checks = [
            'student_accounts_without_profile' => fn () => DB::table('nguoi_dung as u')
                ->join('vai_tro as r', 'r.id', '=', 'u.vai_tro_id')->where('r.ten_vai_tro', 'sinh_vien')
                ->whereNotExists(fn ($q) => $q->selectRaw('1')->from('sinh_vien as s')->whereColumn('s.nguoi_dung_id', 'u.id'))->count(),
            'profiles_without_account' => fn () => DB::table('sinh_vien as s')
                ->whereNotExists(fn ($q) => $q->selectRaw('1')->from('nguoi_dung as u')->whereColumn('u.id', 's.nguoi_dung_id'))->count(),
            'duplicate_student_numbers' => fn () => DB::query()->fromSub(DB::table('sinh_vien')->select('ma_sinh_vien')->groupBy('ma_sinh_vien')->havingRaw('COUNT(*) > 1'), 'dupes')->count(),
            'student_profiles_missing_required_values' => fn () => DB::table('sinh_vien')->whereNull('ma_sinh_vien')->orWhere('ma_sinh_vien', '')->orWhereNull('nganh_id')->orWhereNull('nam_trung_tuyen')->count(),
            'duplicate_user_emails' => fn () => DB::query()->fromSub(DB::table('nguoi_dung')->select('email')->groupBy('email')->havingRaw('COUNT(*) > 1'), 'dupes')->count(),
            'duplicate_class_codes' => fn () => DB::query()->fromSub(DB::table('lop_hoc')->select('ma_lop')->groupBy('ma_lop')->havingRaw('COUNT(*) > 1'), 'dupes')->count(),
            'classes_without_active_teacher' => fn () => DB::table('lop_hoc as c')->whereNotExists(function ($q) {
                $q->selectRaw('1')->from('nguoi_dung as u')->join('vai_tro as r', 'r.id', '=', 'u.vai_tro_id')
                    ->whereColumn('u.id', 'c.giang_vien_id')->where('u.trang_thai', 'hoat_dong')->where('r.ten_vai_tro', 'giang_vien');
            })->count(),
            'class_members_without_account' => fn () => DB::table('thanh_vien_lop as m')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('nguoi_dung as u')->whereColumn('u.id', 'm.sinh_vien_id'))->count(),
            'class_members_without_class' => fn () => DB::table('thanh_vien_lop as m')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('lop_hoc as c')->whereColumn('c.id', 'm.lop_hoc_id'))->count(),
            'assignments_without_class' => fn () => DB::table('bai_tap as a')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('lop_hoc as c')->whereColumn('c.id', 'a.lop_hoc_id'))->count(),
            'assignments_without_creator' => fn () => DB::table('bai_tap as a')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('nguoi_dung as u')->whereColumn('u.id', 'a.nguoi_tao_id'))->count(),
            'submissions_without_user_or_assignment' => fn () => DB::table('bai_nop as s')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('nguoi_dung as u')->whereColumn('u.id', 's.sinh_vien_id'))
                ->orWhereNotExists(fn ($q) => $q->selectRaw('1')->from('bai_tap as a')->whereColumn('a.id', 's.bai_tap_id'))->count(),
            'grades_without_submission' => fn () => DB::table('diem as g')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('bai_nop as s')->whereColumn('s.id', 'g.bai_nop_id'))->count(),
            'attempts_without_student_profile' => fn () => DB::table('bai_kiem_tra_luot_lam as a')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('sinh_vien as s')->whereColumn('s.id', 'a.sinh_vien_id'))->count(),
            'sessions_without_class' => fn () => DB::table('phien_giam_sat as p')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('lop_hoc as c')->whereColumn('c.id', 'p.lop_hoc_id'))->count(),
            'legacy_alerts_without_session_or_user' => fn () => DB::table('canh_bao as a')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('phien_giam_sat as p')->whereColumn('p.id', 'a.phien_id'))
                ->orWhereNotExists(fn ($q) => $q->selectRaw('1')->from('nguoi_dung as u')->whereColumn('u.id', 'a.sinh_vien_id'))->count(),
            'camera_alerts_without_user_or_assignment' => fn () => DB::table('canh_bao_camera as a')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('nguoi_dung as u')->whereColumn('u.id', 'a.sinh_vien_id'))
                ->orWhereNotExists(fn ($q) => $q->selectRaw('1')->from('bai_tap as b')->whereColumn('b.id', 'a.bai_tap_id'))->count(),
            'protection_events_without_profile_or_assignment' => fn () => DB::table('su_kien_bao_ve_bai_kiem_tra as e')->whereNotExists(fn ($q) => $q->selectRaw('1')->from('sinh_vien as s')->whereColumn('s.id', 'e.sinh_vien_id'))
                ->orWhereNotExists(fn ($q) => $q->selectRaw('1')->from('bai_tap as b')->whereColumn('b.id', 'e.bai_tap_id'))->count(),
        ];

        $this->table(['Read-only check', 'Count'], collect($checks)->map(function ($check, $name) {
            return [$name, $check()];
        })->values()->all());

        $this->comment('No row values or personal identifiers were emitted; no data was modified.');
        return self::SUCCESS;
    }
}
