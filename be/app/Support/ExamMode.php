<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

final class ExamMode
{
    public const ONLINE_CAMERA_REQUIRED = 'ONLINE_CAMERA_REQUIRED';
    public const LAB_NO_CAMERA = 'LAB_NO_CAMERA';
    public const HYBRID_PC_LAPTOP = 'HYBRID_PC_LAPTOP';
    public const DEVICE_LAPTOP = 'LAPTOP';
    public const DEVICE_LAB_PC = 'LAB_PC';

    /** Legacy assignments remain camera-required until explicitly configured otherwise. */
    public static function forAssignment(int $baiTapId): string
    {
        if (!Schema::hasTable('bai_tap_hinh_thuc_kiem_tra')) {
            return self::ONLINE_CAMERA_REQUIRED;
        }

        $mode = DB::table('bai_tap_hinh_thuc_kiem_tra')
            ->where('bai_tap_id', $baiTapId)
            ->value('hinh_thuc');

        return in_array($mode, [self::LAB_NO_CAMERA, self::HYBRID_PC_LAPTOP], true)
            ? $mode
            : self::ONLINE_CAMERA_REQUIRED;
    }

    public static function deviceChoice(int $baiTapId, int $sinhVienId): ?string
    {
        if (!Schema::hasTable('bai_kiem_tra_lua_chon_thiet_bi')) return null;
        $choice = DB::table('bai_kiem_tra_lua_chon_thiet_bi')
            ->where('bai_tap_id', $baiTapId)->where('sinh_vien_id', $sinhVienId)
            ->value('loai_thiet_bi');
        return in_array($choice, [self::DEVICE_LAPTOP, self::DEVICE_LAB_PC], true) ? $choice : null;
    }

    public static function requiresCamera(int $baiTapId, ?int $sinhVienId = null): bool
    {
        $mode = self::forAssignment($baiTapId);
        if ($mode === self::ONLINE_CAMERA_REQUIRED) return true;
        if ($mode === self::LAB_NO_CAMERA) return false;
        // For a Hybrid exam, no participant is treated as camera-required until
        // their server-persisted choice exists. With no student ID this reports
        // whether the exam can contain camera participants (teacher/session UI).
        return $sinhVienId === null
            ? true
            : self::deviceChoice($baiTapId, $sinhVienId) === self::DEVICE_LAPTOP;
    }
}
