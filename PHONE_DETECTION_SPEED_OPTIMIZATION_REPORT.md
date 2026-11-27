# Báo cáo tối ưu tốc độ phát hiện điện thoại

## Kết luận

Đã tách ObjectDetector khỏi nhịp FaceDetector 500 ms và thay xác nhận 3/4 mẫu trong 1.200 ms bằng 2 detection dương trên tối đa 3 mẫu frame mới trong cửa sổ 600 ms. Confidence threshold vẫn là 0,5; cooldown vẫn là 2.000 ms. Không có cảnh báo từ một detection đơn lẻ.

Mục tiêu 600 ms là khả thi theo mô hình khi inference ngắn. Chưa có webcam/clip test phù hợp để đo inference thực tế, CPU hoặc độ trễ giao diện; vì vậy không kết luận mục tiêu đạt trên thiết bị thật.

## Cấu hình trước và sau

| Thành phần | Trước | Sau |
|---|---|---|
| Chu kỳ FaceDetector | 500 ms | 500 ms, giữ nguyên |
| Chu kỳ ObjectDetector | Bị vòng 500 ms giới hạn; cấu hình 300 ms không tạo thêm inference | Scheduler riêng, mục tiêu khởi đầu 200 ms; tăng theo inference, cadence mục tiêu tối đa 600 ms |
| Xác nhận | 3 dương tính trong tối đa 4 mẫu, cửa sổ 1.200 ms | 2 dương tính trong tối đa 3 mẫu hợp lệ, cửa sổ 600 ms |
| Confidence | 0,5 | 0,5, giữ nguyên |
| Cooldown | 2.000 ms | 2.000 ms, giữ nguyên |

## Thay đổi kỹ thuật

- `GiamSatCamera.vue`: ObjectDetector có scheduler riêng; mỗi mẫu phải đến từ frame mới. Bỏ kết quả nếu `video.currentTime` thay đổi trong lúc suy luận. Dùng cờ `busy` chung để không chạy chồng lượt detect với FaceDetector. Đo thời gian đồng bộ bằng `performance.now()` và điều chỉnh cadence theo thời gian inference hiện tại/EMA, hướng tới duty-cycle ObjectDetector khoảng 50%.
- `phoneDetectionConfirmation.js`: xác nhận theo 2/3 mẫu mới, timestamp tăng đơn điệu, 600 ms; giữ reset/cooldown 2 giây. Scheduler phân biệt cadence mục tiêu với cadence thực sự khả thi vì inference đồng bộ không thể bắt đầu lượt tiếp theo trước khi lượt hiện tại xong.
- `fe/tests/phone-detection-confirmation.test.js`: kiểm tra nhiễu một frame, detection liên tiếp, frame cũ, cooldown và giới hạn của cadence thích ứng.
- Khi cảnh báo được xác nhận, chụp canvas bằng luồng hiện có. Không đổi model, nhãn, threshold, FaceDetector, WebRTC, autosave hoặc chấm điểm.

## Độ trễ theo mô hình scheduler

Các con số sau là tính toán với thời gian inference giả lập, không phải số đo webcam/model thực tế. Từ detection dương đầu tiên đến khi inference dương thứ hai hoàn tất:

| Inference mỗi lượt | Cadence mục tiêu | Duty-cycle ObjectDetector ước tính | Độ trễ 2 detection | So với 600 ms |
|---:|---:|---:|---:|---|
| 80 ms | 200 ms | 40% | 280 ms | Trong mục tiêu |
| 160 ms | 320 ms | 50% | 480 ms | Trong mục tiêu |
| 200 ms | 400 ms | 50% | 600 ms | Đúng ngưỡng |
| 240 ms | 480 ms | 50% | 720 ms | Vượt mục tiêu |
| 300 ms | 600 ms | 50% | 900 ms | Vượt mục tiêu |
| 700 ms | Mục tiêu 600 ms; cadence thực tế ít nhất 700 ms | 100% khi inference liên tục | Ước tính 1.400 ms | Không thể đạt |

Với inference trên 600 ms, không thể thu được hai kết quả từ hai frame mới trong cửa sổ xác nhận 600 ms bằng detector đồng bộ hiện tại. Ứng dụng không hạ điều kiện đa frame, không dùng lại kết quả cũ và không phát cảnh báo đơn frame; debug báo mục tiêu bị vượt. Muốn đạt SLA trên thiết bị đó cần chạy detector bất đồng bộ/worker phù hợp hoặc dùng phần cứng nhanh hơn. Với inference từ khoảng 200 ms trở lên, thời điểm cảnh báo có thể vượt 600 ms do cần hoàn tất lượt inference thứ hai.

## Quan sát runtime, CPU và độ trễ giao diện

Chế độ debug chỉ có trong development trên localhost khi mở `?aiDebug=1`; nó hiển thị bounding box/confidence, thời gian inference và EMA, cadence thực tế/mục tiêu, độ trễ timer, frame time và duty-cycle proxy. Khi xác nhận cảnh báo, Console ghi thời gian từ detection dương đầu tiên đến lúc vẽ frame bằng chứng.

`detectForVideo()` hiện chạy đồng bộ trên main thread. Thời gian inference có thể chặn tương tác và làm callback autosave chờ; logic autosave không bị thay đổi. Duty-cycle debug là tỷ lệ inference trên cadence, không phải CPU tổng của trình duyệt hay hệ điều hành và không tính FaceDetector.

Không có bộ clip điện thoại/không điện thoại hoặc phiên webcam trình duyệt để đo inference thực, CPU tiến trình, độ trễ nhập liệu/autosave hay thời gian cảnh báo thực tế. Cần đo các chỉ số này trên thiết bị yếu nhất dự kiến triển khai trước khi xác nhận SLA 600 ms.

## Kiểm thử

- `npm run test:unit`: **PASS**, 18/18.
- Vite production build: **PASS**, 181 modules; output tạm tại `performance-tests/results/phone-speed-final`.
- Các test logic bao gồm detection đơn lẻ không cảnh báo, 2/3 mẫu, mẫu/timestamp cũ, frame thay đổi trong inference, cooldown, cadence thích ứng và inference lâu hơn cửa sổ.
- Chưa chạy video có/không có điện thoại. Do đó chưa có kết quả false-positive/false-negative thực nghiệm và không khẳng định độ chính xác đã tăng.

## Rủi ro và bước xác minh tiếp theo

- Hai false positive trong ba mẫu vẫn có thể tạo cảnh báo; AI chỉ đưa ra tín hiệu cần Giảng viên xem xét.
- Điện thoại chỉ xuất hiện thoáng qua, bị che hoặc detection thứ hai bị bỏ sót có thể làm giảm khả năng cảnh báo.
- Trên staging, chạy clip được phép có điện thoại, không có điện thoại và vật thể dễ nhầm; ghi inference, cadence, duty proxy, timer lateness, thời gian xác nhận, độ trễ thao tác/autosave, false positive và false negative. Chưa dùng dữ liệu Sinh viên thật để làm fixture.
