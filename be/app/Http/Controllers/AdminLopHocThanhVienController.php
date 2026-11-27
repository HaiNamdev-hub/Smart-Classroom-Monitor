<?php

namespace App\Http\Controllers;

use App\Models\LopHoc;
use App\Models\NguoiDung;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AdminLopHocThanhVienController extends Controller
{
    public function available(Request $request, int $classId): JsonResponse
    {
        LopHoc::findOrFail($classId);
        $data = $request->validate(['search' => ['nullable', 'string', 'max:255'], 'khoa_id' => ['nullable', 'integer', 'exists:khoa,id'], 'nganh_id' => ['nullable', 'integer', 'exists:nganh,id'], 'nam_trung_tuyen' => ['nullable', 'integer', 'between:1900,' . (now()->year + 1)], 'per_page' => ['nullable', 'integer', 'min:1', 'max:100']]);
        $query = DB::table('nguoi_dung as account')->join('sinh_vien as profile', 'profile.nguoi_dung_id', '=', 'account.id')
            ->join('nganh as department', 'department.id', '=', 'profile.nganh_id')
            ->join('khoa as faculty', 'faculty.id', '=', 'department.khoa_id')
            ->where('account.vai_tro_id', DB::table('vai_tro')->where('ten_vai_tro', 'sinh_vien')->value('id'))
            ->where('account.trang_thai', 'hoat_dong')
            ->whereNotExists(fn($q) => $q->selectRaw('1')->from('thanh_vien_lop as member')->whereColumn('member.sinh_vien_id', 'account.id')->where('member.lop_hoc_id', $classId)->where('member.trang_thai', 'dang_hoc'))
            ->select('account.id as nguoi_dung_id', 'account.ho_ten', 'account.email', 'profile.id as sinh_vien_id', 'profile.ma_sinh_vien', 'profile.nam_trung_tuyen', 'department.ten_nganh', 'faculty.ten_khoa');
        if (!empty($data['search'])) {
            $term = '%' . trim($data['search']) . '%';
            $query->where(fn($q) => $q->where('account.ho_ten', 'like', $term)->orWhere('account.email', 'like', $term)->orWhere('profile.ma_sinh_vien', 'like', $term));
        }
        if (!empty($data['khoa_id'])) $query->where('faculty.id', $data['khoa_id']);
        if (!empty($data['nganh_id'])) $query->where('department.id', $data['nganh_id']);
        if (!empty($data['nam_trung_tuyen'])) $query->where('profile.nam_trung_tuyen', $data['nam_trung_tuyen']);
        return response()->json($query->orderBy('account.ho_ten')->paginate($data['per_page'] ?? 20));
    }

    public function index(Request $request, int $classId): JsonResponse
    {
        $class = LopHoc::findOrFail($classId);
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:255'],
            'khoa_id' => ['nullable', 'integer', 'exists:khoa,id'],
            'nganh_id' => ['nullable', 'integer', 'exists:nganh,id'],
            'nam_trung_tuyen' => ['nullable', 'integer', 'between:1900,' . (now()->year + 1)],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        $query = DB::table('thanh_vien_lop as member')
            ->join('nguoi_dung as account', 'account.id', '=', 'member.sinh_vien_id')
            ->join('sinh_vien as profile', 'profile.nguoi_dung_id', '=', 'account.id')
            ->join('nganh as department', 'department.id', '=', 'profile.nganh_id')
            ->join('khoa as faculty', 'faculty.id', '=', 'department.khoa_id')
            ->where('member.lop_hoc_id', $class->id)
            ->where('member.trang_thai', 'dang_hoc')
            ->select([
                'member.id as membership_id',
                'member.trang_thai',
                'member.created_at as joined_at',
                'account.id as nguoi_dung_id',
                'account.ho_ten',
                'account.email',
                'profile.id as sinh_vien_id',
                'profile.ma_sinh_vien',
                'profile.nam_trung_tuyen',
                'profile.nganh_id',
                'department.ten_nganh',
                'department.ma_nganh',
                'faculty.id as khoa_id',
                'faculty.ten_khoa',
            ]);

        if (!empty($filters['search'])) {
            $term = '%' . trim($filters['search']) . '%';
            $query->where(fn($q) => $q->where('account.ho_ten', 'like', $term)->orWhere('account.email', 'like', $term)->orWhere('profile.ma_sinh_vien', 'like', $term));
        }
        if (!empty($filters['khoa_id'])) $query->where('faculty.id', $filters['khoa_id']);
        if (!empty($filters['nganh_id'])) $query->where('department.id', $filters['nganh_id']);
        if (!empty($filters['nam_trung_tuyen'])) $query->where('profile.nam_trung_tuyen', $filters['nam_trung_tuyen']);

        return response()->json(['lop_hoc' => $class, 'members' => $query->orderBy('account.ho_ten')->paginate($filters['per_page'] ?? 20)]);
    }

    public function store(Request $request, int $classId): JsonResponse
    {
        $class = LopHoc::findOrFail($classId);
        $data = $request->validate(['nguoi_dung_id' => ['required', 'integer', 'exists:nguoi_dung,id']]);
        $student = NguoiDung::whereKey($data['nguoi_dung_id'])->whereHas('vaiTro', fn($q) => $q->where('ten_vai_tro', 'sinh_vien'))->whereHas('sinhVien')->first();
        if (!$student) return response()->json(['message' => 'Tài khoản không có hồ sơ Sinh viên hợp lệ.'], 422);

        [$membershipId, $wasExisting] = DB::transaction(function () use ($class, $student) {
            LopHoc::whereKey($class->id)->lockForUpdate()->firstOrFail();
            $existing = DB::table('thanh_vien_lop')->where('lop_hoc_id', $class->id)->where('sinh_vien_id', $student->id)->first();
            if ($existing) {
                DB::table('thanh_vien_lop')->where('id', $existing->id)->update(['trang_thai' => 'dang_hoc', 'updated_at' => now()]);
                return [$existing->id, true];
            }
            return [DB::table('thanh_vien_lop')->insertGetId(['lop_hoc_id' => $class->id, 'sinh_vien_id' => $student->id, 'trang_thai' => 'dang_hoc', 'created_at' => now(), 'updated_at' => now()]), false];
        }, 3);

        return response()->json(['message' => 'Đã thêm Sinh viên vào lớp.', 'membership_id' => $membershipId, 'nguoi_dung_id' => $student->id], $wasExisting ? 200 : 201);
    }

    public function destroy(int $classId, int $userId): JsonResponse
    {
        $class = LopHoc::findOrFail($classId);
        $result = DB::transaction(function () use ($class, $userId) {
            LopHoc::whereKey($class->id)->lockForUpdate()->firstOrFail();
            $membership = DB::table('thanh_vien_lop')->where('lop_hoc_id', $class->id)->where('sinh_vien_id', $userId)->first();
            if (!$membership || $membership->trang_thai !== 'dang_hoc') return 'missing';
            $activeSession = DB::table('phien_giam_sat')->where('lop_hoc_id', $class->id)->where('trang_thai', 'dang_dien_ra')->exists();
            $activeExamIds = DB::table('bai_tap')->where('lop_hoc_id', $class->id)->where('thoi_gian_bat_dau', '<=', now())->whereRaw('COALESCE(thoi_gian_ket_thuc, han_nop) >= ?', [now()])->pluck('id');
            $profileId = DB::table('sinh_vien')->where('nguoi_dung_id', $userId)->value('id');
            $unfinished = $activeExamIds->isNotEmpty() && DB::table('bai_kiem_tra_luot_lam as attempt')->whereIn('attempt.bai_tap_id', $activeExamIds)->where('attempt.sinh_vien_id', $profileId)->whereNotExists(fn($q) => $q->selectRaw('1')->from('bai_nop as submission')->whereColumn('submission.bai_tap_id', 'attempt.bai_tap_id')->where('submission.sinh_vien_id', $userId))->exists();
            if ($activeSession || $unfinished) return 'active';
            // Keep the unique membership row and all historical references intact.
            DB::table('thanh_vien_lop')->where('id', $membership->id)->update(['trang_thai' => 'da_roi_lop', 'updated_at' => now()]);
            return 'removed';
        }, 3);
        if ($result === 'missing') return response()->json(['message' => 'Sinh viên không có trong lớp này.'], 404);
        if ($result === 'active') return response()->json(['message' => 'Không thể gỡ Sinh viên khi phiên giám sát hoặc lượt thi của Sinh viên đang diễn ra.'], 409);
        return response()->json(['message' => 'Đã đánh dấu Sinh viên rời lớp; lịch sử học tập được giữ nguyên.']);
    }
}
