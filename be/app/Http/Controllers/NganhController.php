<?php

namespace App\Http\Controllers;

use App\Models\Nganh;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Support\Facades\DB;

class NganhController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:255'],
            'khoa_id' => ['nullable', 'integer', 'exists:khoa,id'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        $query = Nganh::query()->with('khoa:id,ma_khoa,ten_khoa')->withCount('sinhViens');
        if (! empty($filters['search'])) {
            $term = trim($filters['search']);
            $query->where(fn ($builder) => $builder
                ->where('ma_nganh', 'like', "%{$term}%")
                ->orWhere('ten_nganh', 'like', "%{$term}%"));
        }
        if (! empty($filters['khoa_id'])) {
            $query->where('khoa_id', $filters['khoa_id']);
        }

        return response()->json($query->orderBy('ten_nganh')->paginate($filters['per_page'] ?? 10));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'khoa_id' => ['required', 'integer', 'exists:khoa,id'],
            'ma_nganh' => ['required', 'string', 'max:255', 'unique:nganh,ma_nganh'],
            'ten_nganh' => ['required', 'string', 'max:255'],
            'mo_ta' => ['nullable', 'string'],
        ]);
        $department = Nganh::create($data);

        return response()->json(['message' => 'Đã thêm ngành.', 'data' => $department->load('khoa')->loadCount('sinhViens')], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $department = Nganh::findOrFail($id);
        $data = $request->validate([
            'khoa_id' => ['required', 'integer', 'exists:khoa,id'],
            'ma_nganh' => ['required', 'string', 'max:255', Rule::unique('nganh', 'ma_nganh')->ignore($department->id)],
            'ten_nganh' => ['required', 'string', 'max:255'],
            'mo_ta' => ['nullable', 'string'],
        ]);
        $department->update($data);

        return response()->json(['message' => 'Đã cập nhật ngành.', 'data' => $department->fresh()->load('khoa')->loadCount('sinhViens')]);
    }

    public function destroy(int $id): JsonResponse
    {
        $blocked = DB::transaction(function () use ($id) {
            $department = Nganh::whereKey($id)->lockForUpdate()->firstOrFail();
            if ($department->sinhViens()->exists()) return true;
            $department->delete();
            return false;
        }, 3);
        if ($blocked) return response()->json(['message' => 'Không thể xóa ngành đang có hồ sơ Sinh viên. Hãy chuyển ngành cho Sinh viên trước.'], 422);

        return response()->json(['message' => 'Đã xóa ngành.']);
    }
}
