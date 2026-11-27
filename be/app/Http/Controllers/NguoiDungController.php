<?php

namespace App\Http\Controllers;

use App\Models\NguoiDung;
use App\Models\VaiTro;
use App\Models\Nganh;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\Rule;

class NguoiDungController extends CrudController
{
    protected string $modelClass = NguoiDung::class;

    public function danhSachNganh(): JsonResponse
    {
        return response()->json(Nganh::query()->orderBy('ten_nganh')->get(['id', 'khoa_id', 'ma_nganh', 'ten_nganh']));
    }

    /*
    |--------------------------------------------------------------------------
    | ĐĂNG NHẬP
    |--------------------------------------------------------------------------
    */

    public function dangNhap(Request $request): JsonResponse
    {
        $credentials = $request->validate([
            'email' => [
                'required',
                'string',
                'email',
                'max:255',
            ],
            'password' => [
                'required',
                'string',
                'max:255',
            ],
        ], [
            'email.required' => 'Vui lòng nhập email.',
            'email.email' => 'Email không hợp lệ.',
            'email.max' => 'Email không được vượt quá 255 ký tự.',

            'password.required' => 'Vui lòng nhập mật khẩu.',
            'password.max' => 'Mật khẩu không được vượt quá 255 ký tự.',
        ]);

        $canonicalEmail = mb_strtolower(trim($credentials['email']));
        $nguoiDung = NguoiDung::query()
            ->whereRaw('LOWER(email) = ?', [$canonicalEmail])
            ->first();

        if (
            ! $nguoiDung ||
            ! Hash::check(
                $credentials['password'],
                $nguoiDung->password
            )
        ) {
            return response()->json([
                'message' => 'Email hoặc mật khẩu không chính xác.',
            ], 401);
        }

        if ($nguoiDung->trang_thai !== 'hoat_dong') {
            return response()->json([
                'message' => 'Email hoặc mật khẩu không chính xác.',
            ], 401);
        }

        $expiresAt = now()->addDay();

        $token = $nguoiDung->createToken(
            'dang-nhap',
            ['*'],
            $expiresAt
        );

        return response()->json([
            'message' => 'Đăng nhập thành công.',
            'token_type' => 'Bearer',
            'access_token' => $token->plainTextToken,
            'expires_at' => $expiresAt->toIso8601String(),
            'nguoi_dung' => $nguoiDung->load('vaiTro'),
        ]);
    }

    /*
    |--------------------------------------------------------------------------
    | KIỂM TRA TOKEN
    |--------------------------------------------------------------------------
    */

    public function checkToken(Request $request): JsonResponse
    {
        if ($request->user()->trang_thai !== 'hoat_dong') {
            return response()->json([
                'message' => 'Tài khoản bị khóa hoặc chưa được kích hoạt.',
            ], 403);
        }

        return response()->json([
            'message' => 'Token hợp lệ.',
            'status' => true,
        ]);
    }

    /*
    |--------------------------------------------------------------------------
    | THÔNG TIN NGƯỜI DÙNG
    |--------------------------------------------------------------------------
    */

    public function thongTinNguoiDung(Request $request): JsonResponse
    {
        if ($request->user()->trang_thai !== 'hoat_dong') {
            return response()->json([
                'message' => 'Tài khoản bị khóa hoặc chưa được kích hoạt.',
            ], 403);
        }

        return response()->json([
            'nguoi_dung' => $request->user()->load('vaiTro'),
        ]);
    }

    /*
    |--------------------------------------------------------------------------
    | ĐĂNG XUẤT
    |--------------------------------------------------------------------------
    */

    public function dangXuat(Request $request): JsonResponse
    {
        // Chỉ thu hồi token đang sử dụng.
        $request->user()
            ->currentAccessToken()
            ->delete();

        return response()->json([
            'message' => 'Đăng xuất thành công.',
        ]);
    }

    /*
    |--------------------------------------------------------------------------
    | VALIDATION RULES
    |--------------------------------------------------------------------------
    */

    protected function rules(?Model $record = null): array
    {
        return [
            'ho_ten' => [
                'required',
                'string',
                'max:255',
            ],

            'email' => [
                'required',
                'email',
                'max:255',

                Rule::unique('nguoi_dung', 'email')
                    ->ignore($record?->id),
            ],

            'password' => [
                $record ? 'nullable' : 'required',
                'string',
                'min:8',
                'max:255',
            ],

            'vai_tro_id' => [
                'required',
                'integer',
                'exists:vai_tro,id',
            ],

            'trang_thai' => [
                'required',

                Rule::in([
                    'hoat_dong',
                    'khong_hoat_dong',
                    'bi_khoa',
                ]),
            ],
        ];
    }

    private function studentRules(Request $request, ?NguoiDung $record = null): array
    {
        $roleId = $request->input('vai_tro_id');
        $isStudent = $roleId && VaiTro::whereKey($roleId)->where('ten_vai_tro', 'sinh_vien')->exists();
        $profile = $record?->sinhVien;
        if ($isStudent) {
            return [
                'ma_sinh_vien' => [$profile ? 'sometimes' : 'required', 'string', 'max:50', Rule::unique('sinh_vien', 'ma_sinh_vien')->ignore($profile?->id)],
                'nganh_id' => [$profile ? 'sometimes' : 'required', 'integer', 'exists:nganh,id'],
                'nam_trung_tuyen' => [$profile ? 'sometimes' : 'required', 'integer', 'between:1900,' . (now()->year + 1)],
                'khoa_id' => ['nullable', 'integer', 'exists:khoa,id'],
                'lop_hoc_ids' => ['sometimes', 'array'],
                'lop_hoc_ids.*' => ['integer', 'distinct', 'exists:lop_hoc,id'],
            ];
        }

        return [
            'ma_sinh_vien' => ['prohibited'],
            'nganh_id' => ['prohibited'],
            'nam_trung_tuyen' => ['prohibited'],
            'khoa_id' => ['prohibited'],
            'lop_hoc_ids' => ['prohibited'],
        ];
    }

    /*
    |--------------------------------------------------------------------------
    | VALIDATION MESSAGES
    |--------------------------------------------------------------------------
    */

    protected function messages(): array
    {
        return [
            // Họ tên
            'ho_ten.required' =>
                'Vui lòng nhập họ và tên.',

            'ho_ten.string' =>
                'Họ và tên không hợp lệ.',

            'ho_ten.max' =>
                'Họ và tên không được vượt quá 255 ký tự.',

            // Email
            'email.required' =>
                'Vui lòng nhập email.',

            'email.email' =>
                'Email không đúng định dạng.',

            'email.max' =>
                'Email không được vượt quá 255 ký tự.',

            'email.unique' =>
                'Email này đã được sử dụng.',

            // Password
            'password.required' =>
                'Vui lòng nhập mật khẩu.',

            'password.string' =>
                'Mật khẩu không hợp lệ.',

            'password.min' =>
                'Mật khẩu phải có ít nhất 8 ký tự.',

            'password.max' =>
                'Mật khẩu không được vượt quá 255 ký tự.',

            // Vai trò
            'vai_tro_id.required' =>
                'Vui lòng chọn vai trò.',

            'vai_tro_id.integer' =>
                'Vai trò không hợp lệ.',

            'vai_tro_id.exists' =>
                'Vai trò được chọn không tồn tại.',

            // Trạng thái
            'trang_thai.required' =>
                'Vui lòng chọn trạng thái.',

            'trang_thai.in' =>
                'Trạng thái được chọn không hợp lệ.',
        ];
    }

    /*
    |--------------------------------------------------------------------------
    | DANH SÁCH NGƯỜI DÙNG
    |--------------------------------------------------------------------------
    */

    public function getNguoiDung(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'search' => [
                'nullable',
                'string',
                'max:255',
            ],

            'vai_tro_id' => [
                'nullable',
                'integer',
                'exists:vai_tro,id',
            ],

            'trang_thai' => [
                'nullable',

                Rule::in([
                    'hoat_dong',
                    'khong_hoat_dong',
                    'bi_khoa',
                ]),
            ],
        ], [
            'search.string' =>
                'Từ khóa tìm kiếm không hợp lệ.',

            'search.max' =>
                'Từ khóa tìm kiếm không được vượt quá 255 ký tự.',

            'vai_tro_id.integer' =>
                'Vai trò không hợp lệ.',

            'vai_tro_id.exists' =>
                'Vai trò được chọn không tồn tại.',

            'trang_thai.in' =>
                'Trạng thái được chọn không hợp lệ.',
        ]);

        $query = NguoiDung::with(['vaiTro', 'sinhVien.nganh', 'thanhVienLops.lopHoc']);

        /*
         * Tìm kiếm theo họ tên hoặc email.
         */
        if (! empty($filters['search'])) {
            $search = $filters['search'];

            $query->where(function ($q) use ($search) {
                $q->where(
                    'ho_ten',
                    'like',
                    '%' . $search . '%'
                )
                ->orWhere(
                    'email',
                    'like',
                    '%' . $search . '%'
                )->orWhereHas('sinhVien', fn ($student) => $student->where('ma_sinh_vien', 'like', '%' . $search . '%'));
            });
        }

        /*
         * Lọc vai trò.
         */
        if (! empty($filters['vai_tro_id'])) {
            $query->where(
                'vai_tro_id',
                $filters['vai_tro_id']
            );
        }

        /*
         * Lọc trạng thái.
         */
        if (! empty($filters['trang_thai'])) {
            $query->where(
                'trang_thai',
                $filters['trang_thai']
            );
        }

        /*
         * Sắp xếp mới nhất và phân trang 10 người.
         */
        return response()->json(
            $query
                ->latest('id')
                ->paginate(10)
        );
    }

    /*
    |--------------------------------------------------------------------------
    | THÊM NGƯỜI DÙNG
    |--------------------------------------------------------------------------
    */

    public function themNguoiDung(Request $request): JsonResponse
    {
        $data = $request->validate(
            $this->rules(),
            $this->messages()
        );
        $profileData = $request->validate($this->studentRules($request));
        $this->validateFacultyDepartment($profileData);
        $classIds = $profileData['lop_hoc_ids'] ?? [];
        unset($profileData['khoa_id'], $profileData['lop_hoc_ids']);
        $user = DB::transaction(function () use ($data, $profileData, $classIds) {
            $user = NguoiDung::create($data);
            if ($profileData) {
                $user->sinhVien()->create($profileData);
                $this->syncStudentClasses($user, $classIds);
            }
            return $user;
        });

        return response()->json([
            'message' => 'Đã thêm người dùng.',
            'data' => $user->load(['vaiTro', 'sinhVien.nganh']),
        ], 201);
    }

    /*
    |--------------------------------------------------------------------------
    | SỬA NGƯỜI DÙNG
    |--------------------------------------------------------------------------
    */

    public function suaNguoiDung(
        Request $request,
        int $id
    ): JsonResponse {
        $user = NguoiDung::findOrFail($id);

        $data = $request->validate(
            $this->rules($user),
            $this->messages()
        );
        $profileData = $request->validate($this->studentRules($request, $user));
        $this->validateFacultyDepartment($profileData);
        $classIds = $profileData['lop_hoc_ids'] ?? null;
        unset($profileData['khoa_id'], $profileData['lop_hoc_ids']);

        /*
         * Không cho quản trị viên tự khóa tài khoản
         * hoặc tự thay đổi vai trò của chính mình.
         */
        if (
            $user->id === $request->user()->id &&
            (
                $data['trang_thai'] !== 'hoat_dong' ||
                (int) $data['vai_tro_id'] !==
                    (int) $user->vai_tro_id
            )
        ) {
            return response()->json([
                'message' =>
                    'Không thể tự khóa tài khoản hoặc thay đổi vai trò của chính mình.',
            ], 422);
        }

        /*
         * Nếu không nhập mật khẩu mới
         * thì giữ mật khẩu hiện tại.
         */
        if (empty($data['password'])) {
            unset($data['password']);
        }

        /*
         * Không cho đổi vai trò nếu người dùng
         * đang có liên kết với lớp học.
         */
        if (
            (int) $data['vai_tro_id'] !==
                (int) $user->vai_tro_id &&
            (
                $user->lopGiangDays()->exists() ||
                $user->thanhVienLops()->exists()
            )
        ) {
            return response()->json([
                'message' =>
                    'Không thể đổi vai trò của người dùng đang có liên kết lớp học.',
            ], 422);
        }

        $newRoleIsStudent = VaiTro::whereKey($data['vai_tro_id'])->where('ten_vai_tro', 'sinh_vien')->exists();
        if (! $newRoleIsStudent && $user->sinhVien()->exists() && ($this->hasDependentStudentHistory($user) || $this->hasDependentUserHistory($user))) {
            return response()->json(['message' => 'Không thể đổi vai trò Sinh viên khi hồ sơ đã có dữ liệu học tập hoặc giám sát. Lịch sử phải được giữ nguyên.'], 422);
        }

        DB::transaction(
            function () use ($user, $data, $profileData, $newRoleIsStudent, $classIds) {
                $user->update($data);
                if ($newRoleIsStudent) {
                    $profile = $user->sinhVien()->first();
                    if ($profile) {
                        $profile->fill($profileData)->save();
                    } else {
                        $user->sinhVien()->create($profileData);
                    }
                    if ($classIds !== null) {
                        $this->syncStudentClasses($user, $classIds);
                    }
                }

                /*
                 * Thu hồi token khi:
                 * - Đổi mật khẩu
                 * - Khóa/vô hiệu hóa tài khoản
                 * - Đổi vai trò
                 */
                if (
                    isset($data['password']) ||
                    $user->trang_thai !== 'hoat_dong' ||
                    $user->wasChanged('vai_tro_id')
                ) {
                    $user->tokens()->delete();
                }
            }
        );

        return response()->json([
            'message' => 'Đã cập nhật người dùng.',
            'data' => $user->load(['vaiTro', 'sinhVien.nganh']),
        ]);
    }

    private function validateFacultyDepartment(array $profileData): void
    {
        if (empty($profileData['khoa_id']) || empty($profileData['nganh_id'])) {
            return;
        }

        abort_unless(
            (int) Nganh::whereKey($profileData['nganh_id'])->value('khoa_id') === (int) $profileData['khoa_id'],
            422,
            'Ngành đã chọn không thuộc khoa đã chọn.'
        );
    }

    /** Membership.sinh_vien_id references nguoi_dung.id in the existing schema. */
    private function syncStudentClasses(NguoiDung $user, array $classIds): void
    {
        $desired = collect($classIds)->map(fn ($id) => (int) $id)->unique()->values();
        $currentActive = DB::table('thanh_vien_lop')->where('sinh_vien_id', $user->id)
            ->where('trang_thai', 'dang_hoc')->pluck('lop_hoc_id')->map(fn ($id) => (int) $id);
        $removed = $currentActive->diff($desired);

        if ($removed->isNotEmpty() && $this->studentHasActiveClassWork($user->id, $removed->all())) {
            abort(409, 'Không thể thay đổi lớp khi Sinh viên đang có bài thi, lượt làm chưa nộp hoặc phiên giám sát đang diễn ra.');
        }

        DB::table('thanh_vien_lop')->where('sinh_vien_id', $user->id)->where('trang_thai', 'dang_hoc')
            ->whereNotIn('lop_hoc_id', $desired->all() ?: [-1])->update(['trang_thai' => 'da_roi_lop', 'updated_at' => now()]);

        foreach ($desired as $classId) {
            $membership = DB::table('thanh_vien_lop')->where('lop_hoc_id', $classId)->where('sinh_vien_id', $user->id)->first();
            if ($membership) {
                DB::table('thanh_vien_lop')->where('id', $membership->id)->update(['trang_thai' => 'dang_hoc', 'updated_at' => now()]);
            } else {
                DB::table('thanh_vien_lop')->insert(['lop_hoc_id' => $classId, 'sinh_vien_id' => $user->id, 'trang_thai' => 'dang_hoc', 'created_at' => now(), 'updated_at' => now()]);
            }
        }
    }

    private function studentHasActiveClassWork(int $userId, array $classIds): bool
    {
        $examIds = DB::table('bai_tap')->whereIn('lop_hoc_id', $classIds)->pluck('id');
        if ($examIds->isEmpty()) return false;
        if (DB::table('phien_giam_sat')->whereIn('lop_hoc_id', $classIds)->where('trang_thai', 'dang_dien_ra')->exists()) return true;
        return DB::table('bai_kiem_tra_luot_lam as attempt')->whereIn('attempt.bai_tap_id', $examIds)
            ->where('attempt.sinh_vien_id', function ($query) use ($userId) {
                $query->select('id')->from('sinh_vien')->where('nguoi_dung_id', $userId)->limit(1);
            })
            ->whereNotExists(function ($query) use ($userId) {
                $query->selectRaw('1')->from('bai_nop as submission')->whereColumn('submission.bai_tap_id', 'attempt.bai_tap_id')->where('submission.sinh_vien_id', $userId);
            })->exists();
    }

    /*
    |--------------------------------------------------------------------------
    | XÓA NGƯỜI DÙNG
    |--------------------------------------------------------------------------
    */

    public function xoaNguoiDung(
        Request $request,
        int $id
    ): JsonResponse {
        $user = NguoiDung::findOrFail($id);

        /*
         * Không được tự xóa tài khoản.
         */
        if (
            $user->id ===
            $request->user()->id
        ) {
            return response()->json([
                'message' =>
                    'Không thể xóa tài khoản của chính mình.',
            ], 422);
        }

        /*
         * Không xóa người dùng nếu đang
         * liên kết với lớp học.
         */
        if (
            $user->lopGiangDays()->exists() ||
            $user->thanhVienLops()->exists() ||
            $user->baiTapDaTaos()->exists() ||
            $user->baiNops()->exists() ||
            $user->diemDaChams()->exists() ||
            $user->phienDaTaos()->exists() ||
            $this->hasDependentUserHistory($user) ||
            $this->hasDependentStudentHistory($user)
        ) {
            return response()->json([
                'message' =>
                    'Không thể xóa tài khoản còn liên kết lớp học, bài tập, bài nộp, điểm hoặc lịch sử Sinh viên/giám sát.',
            ], 422);
        }

        DB::transaction(
            function () use ($user) {
                // Xóa toàn bộ token trước.
                $user->tokens()->delete();

                // Xóa người dùng.
                $user->delete();
            }
        );

        return response()->json([
            'message' =>
                'Đã xóa người dùng.',
        ]);
    }

    /**
     * Guard dependent rows that reference the student profile ID rather
     * than nguoi_dung.id. These foreign keys cascade on account deletion.
     */
    private function hasDependentStudentHistory(NguoiDung $user): bool
    {
        $studentProfileId = DB::table('sinh_vien')
            ->where('nguoi_dung_id', $user->id)
            ->value('id');

        if ($studentProfileId === null) {
            return false;
        }

        foreach ([
            'bai_kiem_tra_luot_lam',
            'bai_lam_nhap',
            'vi_pham_kiem_tra',
            'su_kien_bao_ve_bai_kiem_tra',
            'bai_kiem_tra_lua_chon_thiet_bi',
        ] as $table) {
            if (
                Schema::hasTable($table) &&
                DB::table($table)->where('sinh_vien_id', $studentProfileId)->exists()
            ) {
                return true;
            }
        }

        return false;
    }

    /** Protect legacy surveillance tables whose student FK is nguoi_dung.id. */
    private function hasDependentUserHistory(NguoiDung $user): bool
    {
        foreach ([
            'canh_bao',
            'canh_bao_camera',
            'hoat_dong',
            'anh_man_hinh',
        ] as $table) {
            if (
                Schema::hasTable($table) &&
                DB::table($table)->where('sinh_vien_id', $user->id)->exists()
            ) {
                return true;
            }
        }

        return false;
    }
}
