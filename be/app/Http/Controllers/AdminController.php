<?php

namespace App\Http\Controllers;

use App\Models\CanhBao;
use App\Models\LopHoc;
use App\Models\NguoiDung;
use App\Models\PhienGiamSat;
use App\Models\BaiTap;
use App\Models\BaiNop;
use App\Models\SinhVien;
use App\Models\Khoa;
use App\Models\Nganh;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Http\JsonResponse;

class AdminController extends Controller
{
    public function getData(): JsonResponse
    {
        return response()->json([
            'thong_ke' => [
                'nguoi_dung' => NguoiDung::count(),
                'sinh_vien' => SinhVien::count(),
                'khoa' => Khoa::count(),
                'nganh' => Nganh::count(),
                'tai_khoan_bi_khoa' => NguoiDung::where('trang_thai', 'bi_khoa')->count(),
                'lop_hoc' => LopHoc::count(),
                'bai_tap' => BaiTap::count(),
                'bai_nop' => BaiNop::count(),
                'giang_vien' => NguoiDung::whereHas('vaiTro', fn ($q) => $q->where('ten_vai_tro', 'giang_vien'))->count(),
                'phien_dang_dien_ra' => PhienGiamSat::where('trang_thai', 'dang_dien_ra')->count(),
                'canh_bao_chua_xu_ly' => CanhBao::where('da_xu_ly', false)->count(),
                'canh_bao_camera' => Schema::hasTable('canh_bao_camera') ? DB::table('canh_bao_camera')->count() : 0,
                'su_kien_bao_ve' => Schema::hasTable('su_kien_bao_ve_bai_kiem_tra') ? DB::table('su_kien_bao_ve_bai_kiem_tra')->count() : 0,
            ],
            'lop_hoc' => LopHoc::with('giangVien:id,ho_ten')->withCount('thanhViens')->latest('id')->limit(5)->get(),
            'nguoi_dung' => NguoiDung::with('vaiTro')->latest('id')->limit(5)->get(),
            'sinh_vien_theo_khoa' => DB::table('khoa as faculty')
                ->leftJoin('nganh as department', 'department.khoa_id', '=', 'faculty.id')
                ->leftJoin('sinh_vien as student', 'student.nganh_id', '=', 'department.id')
                ->select('faculty.id', 'faculty.ma_khoa', 'faculty.ten_khoa')
                ->selectRaw('COUNT(student.id) as sinh_vien_count')
                ->groupBy('faculty.id', 'faculty.ma_khoa', 'faculty.ten_khoa')
                ->orderBy('faculty.ten_khoa')->get(),
            'sinh_vien_theo_nganh' => DB::table('nganh as department')
                ->join('khoa as faculty', 'faculty.id', '=', 'department.khoa_id')
                ->leftJoin('sinh_vien as student', 'student.nganh_id', '=', 'department.id')
                ->select('department.id', 'department.ma_nganh', 'department.ten_nganh', 'faculty.id as khoa_id', 'faculty.ten_khoa')
                ->selectRaw('COUNT(student.id) as sinh_vien_count')
                ->groupBy('department.id', 'department.ma_nganh', 'department.ten_nganh', 'faculty.id', 'faculty.ten_khoa')
                ->orderBy('faculty.ten_khoa')->orderBy('department.ten_nganh')->get(),
        ]);
    }
}
