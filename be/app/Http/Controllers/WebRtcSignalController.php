<?php

namespace App\Http\Controllers;

use App\Events\WebRtcSignalEvent;
use App\Models\PhienGiamSat;
use App\Models\SinhVien;
use App\Models\ThanhVienLop;
use App\Support\ExamMode;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\Rule;

class WebRtcSignalController extends Controller
{
    /**
     * Gửi tín hiệu WebRTC signaling an toàn qua Sanctum.
     *
     * POST /api/webrtc/signal
     */
    public function signal(Request $request): JsonResponse
    {
        $user = $request->user();

        if (!$user) {
            return response()->json([
                'status' => false,
                'message' => 'Bạn chưa đăng nhập.',
            ], 401);
        }

        $validated = $request->validate([
            'phienId' => ['required', 'integer'],
            'sinhVienId' => ['required', 'integer'],
            'type' => [
                'required',
                'string',
                Rule::in([
                    'offer',
                    'answer',
                    'candidate',
                    'candidates',
                    'camera_ready',
                    'camera_stopped',
                    'request_offer',
                ]),
            ],
            'data' => ['nullable'],
        ]);

        $phienId = (int) $validated['phienId'];
        $sinhVienId = (int) $validated['sinhVienId'];
        $type = $validated['type'];

        // Ràng buộc cấu trúc và giới hạn kích thước payload của từng loại tín hiệu WebRTC
        $this->validateSignalPayload($request, $type);

        $data = $validated['data'] ?? null;

        // 1. Kiểm tra phiên giám sát
        $phien = PhienGiamSat::query()
            ->with('lopHoc')
            ->find($phienId);

        if (!$phien) {
            return response()->json([
                'status' => false,
                'message' => 'Phiên giám sát không tồn tại.',
            ], 404);
        }

        if ($phien->trang_thai !== 'dang_dien_ra') {
            return response()->json([
                'status' => false,
                'message' => 'Phiên giám sát không đang diễn ra.',
            ], 403);
        }

        // `sinhVienId` trên signaling là sinh_vien.id. Bảng thành viên
        // lại lưu nguoi_dung.id, nên đổi qua đúng quan hệ trước khi kiểm tra.
        $targetStudent = SinhVien::query()->find($sinhVienId);
        if (!$targetStudent) {
            return response()->json([
                'status' => false,
                'message' => 'Không tìm thấy hồ sơ Sinh viên.',
            ], 404);
        }

        // 2. Kiểm tra Sinh viên mục tiêu có thuộc lớp của phiên không
        $thuocLop = ThanhVienLop::query()
            ->where('lop_hoc_id', $phien->lop_hoc_id)
            ->where('sinh_vien_id', $targetStudent->nguoi_dung_id)
            ->exists();

        if (!$thuocLop) {
            return response()->json([
                'status' => false,
                'message' => 'Sinh viên không thuộc lớp của phiên này.',
            ], 403);
        }

        // 3. Xác minh vai trò người gửi (không tin cậy role từ client)
        $isTeacher = $phien->lopHoc
            && (int) $phien->lopHoc->giang_vien_id === (int) $user->id;

        $isSelfStudent = (int) $targetStudent->nguoi_dung_id === (int) $user->id;

        if (!$isTeacher && !$isSelfStudent) {
            return response()->json([
                'status' => false,
                'message' => 'Bạn không có quyền gửi tín hiệu trong phiên giám sát này.',
            ], 403);
        }

        // A linked PC-mode participant has no webcam signaling path. Keep old
        // sessions without an exam link compatible with their legacy behavior.
        if ($phien->bai_tap_id && !ExamMode::requiresCamera((int) $phien->bai_tap_id, (int) $targetStudent->id)) {
            return response()->json([
                'status' => false,
                'message' => 'Lựa chọn thiết bị của Sinh viên này không sử dụng WebRTC camera.',
            ], 409);
        }

        $allowedTypes = $isTeacher
            ? ['answer', 'candidate', 'candidates', 'request_offer']
            : ['offer', 'candidate', 'candidates', 'camera_ready', 'camera_stopped'];

        if (!in_array($type, $allowedTypes, true)) {
            return response()->json([
                'status' => false,
                'message' => 'Loại tín hiệu không hợp lệ với vai trò người gửi.',
            ], 403);
        }

        $senderRole = $isTeacher ? 'teacher' : 'student';

        // 4. Phát tín hiệu qua Reverb WebSocket (loại trừ chính socket người gửi)
        try {
            broadcast(new WebRtcSignalEvent(
                phienId: $phienId,
                sinhVienId: $sinhVienId,
                senderRole: $senderRole,
                type: $type,
                data: $data
            ))->toOthers();
        } catch (\Throwable $e) {
            Log::error('WebRTC signaling broadcast failed', [
                'phien_id' => $phienId,
                'sinh_vien_id' => $sinhVienId,
                'sender_role' => $senderRole,
                'signal_type' => $type,
                'sdp_bytes' => is_array($data) && isset($data['sdp']) && is_string($data['sdp'])
                    ? strlen($data['sdp'])
                    : null,
                'candidate_count' => $type === 'candidates' && is_array($data)
                    ? count($data)
                    : ($type === 'candidate' ? 1 : null),
                'exception' => $e::class,
                'message' => substr($e->getMessage(), 0, 240),
            ]);

            return response()->json([
                'status' => false,
                'message' => 'Máy chủ signaling WebSocket tạm thời gián đoạn hoặc quá tải.',
            ], 503);
        }

        return response()->json([
            'status' => true,
            'message' => 'Đã gửi tín hiệu WebRTC thành công.',
        ]);
    }

    /**
     * Xác thực cấu trúc và giới hạn kích thước payload dữ liệu WebRTC.
     */
    private function validateSignalPayload(Request $request, string $type): void
    {
        if (in_array($type, ['offer', 'answer'], true)) {
            $request->validate([
                'data' => ['required', 'array'],
                'data.type' => ['required', 'string', Rule::in(['offer', 'answer'])],
                'data.sdp' => ['required', 'string', 'max:65536'],
            ]);
        } elseif ($type === 'candidate') {
            if ($request->filled('data')) {
                $request->validate([
                    'data' => ['array'],
                    'data.candidate' => ['required', 'string', 'max:4096'],
                    'data.sdpMid' => ['nullable', 'string', 'max:255'],
                    'data.sdpMLineIndex' => ['nullable', 'integer', 'min:0', 'max:65535'],
                    'data.usernameFragment' => ['nullable', 'string', 'max:255'],
                ]);
            }
        } elseif ($type === 'candidates') {
            $request->validate([
                'data' => ['required', 'array', 'min:1', 'max:24'],
                'data.*.candidate' => ['required', 'string', 'max:4096'],
                'data.*.sdpMid' => ['nullable', 'string', 'max:255'],
                'data.*.sdpMLineIndex' => ['nullable', 'integer', 'min:0', 'max:65535'],
                'data.*.usernameFragment' => ['nullable', 'string', 'max:255'],
            ]);
        } elseif ($type === 'request_offer') {
            if ($request->filled('data')) {
                $request->validate([
                    'data' => ['array'],
                    'data.restart' => ['nullable', 'boolean'],
                ]);
            }
        }
    }
}
