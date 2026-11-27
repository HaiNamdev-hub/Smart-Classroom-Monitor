<?php

namespace App\Http\Controllers;

use App\Models\Khoa;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Support\Facades\DB;

class KhoaController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:255'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        $query = Khoa::query()->withCount('nganhs');
        if (! empty($filters['search'])) {
            $term = trim($filters['search']);
            $query->where(fn ($builder) => $builder
                ->where('ma_khoa', 'like', "%{$term}%")
                ->orWhere('ten_khoa', 'like', "%{$term}%"));
        }

        return response()->json($query->orderBy('ten_khoa')->paginate($filters['per_page'] ?? 10));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'ma_khoa' => ['required', 'string', 'max:255', 'unique:khoa,ma_khoa'],
            'ten_khoa' => ['required', 'string', 'max:255'],
            'mo_ta' => ['nullable', 'string'],
        ]);

        $faculty = Khoa::create($data);

        return response()->json(['message' => 'Đã thêm khoa.', 'data' => $faculty->loadCount('nganhs')], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $faculty = Khoa::findOrFail($id);
        $data = $request->validate([
            'ma_khoa' => ['required', 'string', 'max:255', Rule::unique('khoa', 'ma_khoa')->ignore($faculty->id)],
            'ten_khoa' => ['required', 'string', 'max:255'],
            'mo_ta' => ['nullable', 'string'],
        ]);
        $faculty->update($data);

        return response()->json(['message' => 'Đã cập nhật khoa.', 'data' => $faculty->fresh()->loadCount('nganhs')]);
    }

    public function destroy(int $id): JsonResponse
    {
        $blocked = DB::transaction(function () use ($id) {
            $faculty = Khoa::whereKey($id)->lockForUpdate()->firstOrFail();
            if ($faculty->nganhs()->exists()) return true;
            $faculty->delete();
            return false;
        }, 3);
        if ($blocked) return response()->json(['message' => 'Không thể xóa khoa đang có ngành. Hãy chuyển hoặc lưu trữ các ngành phụ thuộc trước.'], 422);

        return response()->json(['message' => 'Đã xóa khoa.']);
    }
}
