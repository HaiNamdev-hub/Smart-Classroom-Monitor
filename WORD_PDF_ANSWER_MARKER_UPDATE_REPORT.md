# Báo cáo cập nhật marker đáp án đúng Word/PDF

## Thay đổi

- `be/app/Http/Controllers/GiangVienNhapCauHoiController.php`: parser Word/PDF nhận marker `*` trước nhãn A–F, hỗ trợ dấu chấm và ngoặc đóng, đồng thời chuẩn hóa khoảng trắng quanh marker. Marker chỉ dùng để xác định đáp án đúng và không được đưa vào nội dung phương án.
- Nếu có nhiều phương án đánh dấu trong một câu trắc nghiệm, parser trả lỗi 422 nêu rõ chỉ được chọn một đáp án. Nếu marker và dòng `Đáp án:` cùng tồn tại nhưng khác nhau, parser trả lỗi 422 với hai lựa chọn xung đột. Nếu hai cách trùng nhau, import được chấp nhận.
- Không có marker thì parser tiếp tục dùng dòng `Đáp án:` như trước. Quy tắc lưu hiện tại vẫn từ chối câu trắc nghiệm không có một đáp án đúng hợp lệ. Nhánh tự luận và `Đáp án mẫu:` không thay đổi.
- `fe/src/components/GiangVien/BaiTap/TaoBaiKiemTra.vue`: mẫu Word/PDF dùng `*A.` và hướng dẫn thêm `*A)`; ghi rõ file cũ còn được hỗ trợ.
- `be/tests/Feature/RetiredQuestionBankExamWorkflowTest.php`: bổ sung feature tests upload DOCX/PDF, lưu đáp án đúng, marker có khoảng trắng, cả `.`/`)`, marker trùng/xung đột và tương thích DOCX cũ.

## Kiểm thử

- PHP syntax cho controller và feature test: **PASS**.
- Laravel feature tests liên quan: **PASS**, 4 tests / 18 assertions; gồm import DOCX cũ, DOCX có hai marker, kiểm tra xung đột và PDF có marker dạng `* B)`.
- `npm run test:unit`: **PASS**, 18/18.
- Vite production build: **PASS**, 181 modules; output tạm tại `performance-tests/results/word-pdf-marker`.
- `git diff --check`: **PASS**.

Không thay đổi dữ liệu production hoặc schema. Chưa commit/push.
