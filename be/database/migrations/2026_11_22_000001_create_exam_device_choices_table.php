<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('bai_kiem_tra_lua_chon_thiet_bi', function (Blueprint $table) {
            $table->id();
            $table->foreignId('bai_tap_id')->constrained('bai_tap')->cascadeOnDelete();
            // Exam attempts use sinh_vien.id (unlike class membership/submissions).
            $table->foreignId('sinh_vien_id')->constrained('sinh_vien')->cascadeOnDelete();
            $table->string('loai_thiet_bi', 20);
            $table->timestamps();
            $table->unique(['bai_tap_id', 'sinh_vien_id'], 'exam_device_choice_unique');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('bai_kiem_tra_lua_chon_thiet_bi');
    }
};
