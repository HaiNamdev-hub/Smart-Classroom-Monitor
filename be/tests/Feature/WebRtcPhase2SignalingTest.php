<?php

namespace Tests\Feature;

use App\Events\WebRtcSignalEvent;
use App\Models\NguoiDung;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Broadcast;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Log;
use Laravel\Reverb\Servers\Reverb\Http\Connection as ReverbHttpConnection;
use Laravel\Reverb\Servers\Reverb\Http\Request as ReverbHttpRequest;
use Laravel\Sanctum\Sanctum;
use OverflowException;
use Tests\TestCase;

class WebRtcPhase2SignalingTest extends TestCase
{
    use RefreshDatabase;

    private function createSessionFixture(): array
    {
        $now = now();
        $roleId = DB::table('vai_tro')->insertGetId([
            'ten_vai_tro' => 'sinh_vien',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $teacherId = DB::table('nguoi_dung')->insertGetId([
            'ho_ten' => 'Teacher Phase2',
            'email' => 'teacher-p2@example.test',
            'password' => 'secret',
            'vai_tro_id' => $roleId,
            'trang_thai' => 'hoat_dong',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $studentUserId = DB::table('nguoi_dung')->insertGetId([
            'ho_ten' => 'Student Phase2',
            'email' => 'student-p2@example.test',
            'password' => 'secret',
            'vai_tro_id' => $roleId,
            'trang_thai' => 'hoat_dong',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $facultyId = DB::table('khoa')->insertGetId([
            'ma_khoa' => 'P2-FAC',
            'ten_khoa' => 'Phase2 Faculty',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $majorId = DB::table('nganh')->insertGetId([
            'khoa_id' => $facultyId,
            'ma_nganh' => 'P2-MAJ',
            'ten_nganh' => 'Phase2 Major',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $studentProfileId = DB::table('sinh_vien')->insertGetId([
            'nguoi_dung_id' => $studentUserId,
            'nganh_id' => $majorId,
            'ma_sinh_vien' => 'P2-001',
            'nam_trung_tuyen' => (int) $now->format('Y'),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $classId = DB::table('lop_hoc')->insertGetId([
            'ma_lop' => 'P2-CLASS',
            'ten_lop' => 'Phase2 Class',
            'giang_vien_id' => $teacherId,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('thanh_vien_lop')->insert([
            'lop_hoc_id' => $classId,
            'sinh_vien_id' => $studentUserId,
            'trang_thai' => 'dang_hoc',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $assignmentId = DB::table('bai_tap')->insertGetId([
            'lop_hoc_id' => $classId,
            'nguoi_tao_id' => $teacherId,
            'tieu_de' => 'Phase2 WebRTC Test',
            'thoi_gian_bat_dau' => $now->copy()->subHour(),
            'thoi_gian_ket_thuc' => $now->copy()->addHour(),
            'han_nop' => $now->copy()->addHour(),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $sessionId = DB::table('phien_giam_sat')->insertGetId([
            'lop_hoc_id' => $classId,
            'bai_tap_id' => $assignmentId,
            'nguoi_tao_id' => $teacherId,
            'ten_phien' => 'Phase2 Session',
            'thoi_gian_bat_dau' => $now->copy()->subMinute(),
            'trang_thai' => 'dang_dien_ra',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return [$teacherId, $studentUserId, $studentProfileId, $sessionId];
    }

    public function test_reverb_buffer_and_signaling_endpoint_support_offer_and_answer_above_10kb_within_safe_bounds(): void
    {
        [$teacherId, $studentUserId, $studentProfileId, $sessionId] = $this->createSessionFixture();
        Event::fake([WebRtcSignalEvent::class]);

        $largeSdp = "v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n"
            . str_repeat("a=candidate:1 1 udp 2122260223 192.168.1.10 54321 typ host\r\n", 220);
        $this->assertGreaterThan(12000, strlen($largeSdp));

        // 1. Reproduce Reverb HTTP 10,000-byte overflow and verify configured max_request_size accepts >12KB
        $envelopeJson = json_encode([
            'name' => 'webrtc.signal',
            'channels' => ['private-exam-monitor.' . $sessionId . '.student.' . $studentProfileId],
            'data' => json_encode([
                'phienId' => $sessionId,
                'sinhVienId' => $studentProfileId,
                'senderRole' => 'student',
                'type' => 'offer',
                'data' => ['type' => 'offer', 'sdp' => $largeSdp],
            ]),
        ]);
        $rawHttp = "POST /apps/1/events HTTP/1.1\r\nHost: 127.0.0.1:8080\r\nContent-Length: "
            . strlen($envelopeJson) . "\r\n\r\n" . $envelopeJson;

        $this->assertGreaterThanOrEqual(131072, (int) config('reverb.servers.reverb.max_request_size'));
        $this->assertGreaterThanOrEqual(131072, (int) config('reverb.apps.apps.0.max_message_size'));

        $makeConn = static fn () => new class extends ReverbHttpConnection {
            public function __construct()
            {
                $this->id = 1;
            }
        };

        $overflowed = false;
        try {
            ReverbHttpRequest::from($rawHttp, $makeConn(), 10_000);
        } catch (OverflowException) {
            $overflowed = true;
        }
        $this->assertTrue($overflowed, '10,000-byte limit must reject >12KB SDP envelope');

        $parsed = ReverbHttpRequest::from($rawHttp, $makeConn(), (int) config('reverb.servers.reverb.max_request_size'));
        $this->assertNotNull($parsed);

        // 2. Verify POST /api/webrtc/signal accepts >12KB Offer & Answer, rejects unbounded >64KB SDP
        Sanctum::actingAs(NguoiDung::query()->findOrFail($studentUserId));
        $this->postJson('/api/webrtc/signal', [
            'phienId' => $sessionId,
            'sinhVienId' => $studentProfileId,
            'type' => 'offer',
            'data' => ['type' => 'offer', 'sdp' => $largeSdp],
        ])->assertOk();

        $this->postJson('/api/webrtc/signal', [
            'phienId' => $sessionId,
            'sinhVienId' => $studentProfileId,
            'type' => 'offer',
            'data' => ['type' => 'offer', 'sdp' => str_repeat('a', 70000)],
        ])->assertStatus(422);

        Sanctum::actingAs(NguoiDung::query()->findOrFail($teacherId));
        $this->postJson('/api/webrtc/signal', [
            'phienId' => $sessionId,
            'sinhVienId' => $studentProfileId,
            'type' => 'answer',
            'data' => ['type' => 'answer', 'sdp' => $largeSdp],
        ])->assertOk();
    }

    public function test_batched_candidates_validation_accepts_valid_batch_and_rejects_malformed_or_oversized_batches(): void
    {
        [$teacherId, $studentUserId, $studentProfileId, $sessionId] = $this->createSessionFixture();
        Event::fake([WebRtcSignalEvent::class]);

        Sanctum::actingAs(NguoiDung::query()->findOrFail($studentUserId));
        $this->postJson('/api/webrtc/signal', [
            'phienId' => $sessionId,
            'sinhVienId' => $studentProfileId,
            'type' => 'candidates',
            'data' => [
                ['candidate' => 'candidate:1 1 udp 2122260223 192.168.1.10 50000 typ host', 'sdpMid' => '0', 'sdpMLineIndex' => 0],
                ['candidate' => 'candidate:2 1 tcp 1518280447 192.168.1.10 9 typ host tcptype active', 'sdpMid' => '0', 'sdpMLineIndex' => 0],
            ],
        ])->assertOk();

        Event::assertDispatched(WebRtcSignalEvent::class, function (WebRtcSignalEvent $event) {
            return $event->type === 'candidates' && is_array($event->data) && count($event->data) === 2;
        });

        // Empty batch rejected
        $this->postJson('/api/webrtc/signal', [
            'phienId' => $sessionId,
            'sinhVienId' => $studentProfileId,
            'type' => 'candidates',
            'data' => [],
        ])->assertStatus(422);

        // Over 24 items rejected
        $oversized = array_fill(0, 25, [
            'candidate' => 'candidate:1 1 udp 2122260223 192.168.1.10 50000 typ host',
            'sdpMid' => '0',
            'sdpMLineIndex' => 0,
        ]);
        $this->postJson('/api/webrtc/signal', [
            'phienId' => $sessionId,
            'sinhVienId' => $studentProfileId,
            'type' => 'candidates',
            'data' => $oversized,
        ])->assertStatus(422);
    }

    public function test_broadcast_exception_returns_503_and_logs_safe_metadata_without_sdp(): void
    {
        [$teacherId, $studentUserId, $studentProfileId, $sessionId] = $this->createSessionFixture();

        Broadcast::shouldReceive('event')
            ->once()
            ->andThrow(new \RuntimeException('Reverb socket unreachable'));

        $loggedContext = null;
        Log::shouldReceive('error')
            ->once()
            ->withArgs(function ($message, $context) use (&$loggedContext) {
                $loggedContext = ['message' => $message, 'context' => $context];
                return true;
            });

        Sanctum::actingAs(NguoiDung::query()->findOrFail($studentUserId));
        $secretMarker = 'SECRET_SDP_LINE_DO_NOT_LOG';
        $response = $this->postJson('/api/webrtc/signal', [
            'phienId' => $sessionId,
            'sinhVienId' => $studentProfileId,
            'type' => 'offer',
            'data' => [
                'type' => 'offer',
                'sdp' => "v=0\r\n" . $secretMarker . "\r\n",
            ],
        ]);

        $response->assertStatus(503);
        $this->assertNotNull($loggedContext);
        $this->assertSame($sessionId, $loggedContext['context']['phien_id']);
        $this->assertSame($studentProfileId, $loggedContext['context']['sinh_vien_id']);
        $this->assertSame('offer', $loggedContext['context']['signal_type']);
        $this->assertGreaterThan(10, $loggedContext['context']['sdp_bytes']);
        $this->assertStringNotContainsString($secretMarker, json_encode($loggedContext));
    }
}
