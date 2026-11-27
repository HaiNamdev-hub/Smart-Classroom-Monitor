# Báo cáo kiểm tra cảnh báo nhầm phát hiện điện thoại

## Kết luận và nguyên nhân

Đã xác định đường đi trong `GiamSatCamera.vue`: MediaPipe `ObjectDetector` dùng model `efficientdet_lite0_uint8.tflite` (EfficientDet Lite0, nhãn COCO), chỉ cho phép class `cell phone`, cấu hình `scoreThreshold: 0.5`; phía ứng dụng cũng nhận nhãn `cell phone`/`mobile phone` khi score từ `0.5` trở lên.

Nguyên nhân ở logic ứng dụng là cảnh báo được phát ngay trên một kết quả duy nhất: `PHONE_WARNING_MS` trước đây bằng `0`, và một detection vượt 0,5 lập tức gọi `emitWarning('phat_hien_dien_thoai', ...)`. Vòng ObjectDetector chạy theo frame mới, được kiểm tra khoảng 300 ms nhưng bị giới hạn bởi vòng camera 500 ms. Một false positive thoáng qua vì thế đủ để gọi API tạo cảnh báo và bắt đầu upload ảnh bằng chứng. Mã nguồn không có bước xác nhận đa khung hình.

Không thể truy ngược detection cụ thể của cảnh báo lịch sử chỉ từ ảnh bằng chứng: hệ thống không lưu score/bounding box hoặc log detection cùng event. Do đó kết luận trên xác định được nguyên nhân khả dĩ trực tiếp trong code, nhưng không khẳng định model đã nhầm vật thể cụ thể nào trong ảnh của Sinh viên.

## Kết quả kiểm tra luồng và sửa đổi

- Detection dùng `detectForVideo()` đồng bộ; trước đây không kiểm tra video có tiến sang frame khác trong lúc suy luận hay không. Đã bỏ kết quả khi `video.currentTime` đổi giữa lúc chụp mốc frame và khi suy luận hoàn tất. Timestamp cũ/không tăng cũng bị bỏ qua ở bộ xác nhận.
- Ảnh bằng chứng được vẽ đồng bộ từ video vào canvas ngay lúc cảnh báo được phát, sau đó JPEG encode/upload bất đồng bộ. Đã giữ nguyên cơ chế này; giờ cảnh báo điện thoại chỉ được phát sau xác nhận đa frame, và kết quả frame đã cũ không đi vào xác nhận.
- Đã thay điều kiện một-frame bằng xác nhận **3 detection dương trong tối đa 4 mẫu**, trong cửa sổ 1.2 giây; các mẫu dương phải cách nhau không quá 900 ms và trải dài ít nhất 600 ms. Cảnh báo vẫn phát một lần mỗi đợt; đợt kết thúc sau 2 giây không detection để khớp cooldown cũ.
- Không đổi model, class label hoặc confidence threshold 0,5. Không sửa Backend, dữ liệu cảnh báo, ngưỡng khóa bài, WebRTC hoặc MediaPipe FaceDetector.

## Debug mode

Trên Vite development tại `localhost`/`127.0.0.1`, mở trang thi với query `?aiDebug=1`. Camera panel sẽ hiển thị bounding box điện thoại, class, confidence, thời gian suy luận, `video.currentTime` và trạng thái frame mới/bị loại. Console chỉ ghi thời gian từ khi xác nhận đến lúc vẽ frame bằng chứng; không ghi ảnh, tên, MSSV, event ID hoặc toàn bộ dữ liệu nhận diện. Chế độ này bị tắt trong production build và trên host không phải local.

## Files thay đổi

- `fe/src/components/SinhVien/LamBaiKiemTra/GiamSatCamera.vue`: đa khung hình, loại kết quả frame cũ, debug test-only, đo độ trễ tới lúc vẽ canvas và cập nhật mô tả chính sách.
- `fe/src/services/phoneDetectionConfirmation.js`: helper thuần cho xác nhận detection theo thời gian và so sánh frame.
- `fe/tests/phone-detection-confirmation.test.js`: test nhiễu đơn lẻ, detection liên tiếp, timestamp cũ, frame đổi và cooldown.
- `PHONE_DETECTION_FALSE_POSITIVE_REPORT.md`: báo cáo này.

## Kiểm thử

- `npm run test:unit`: **PASS**, 17/17 tests; gồm 5 test mới cho xác nhận điện thoại.
- Vite production build: **PASS**, 181 modules; output được ghi vào `performance-tests/results/phone-detection-final`.
- Các bài test là kiểm thử logic với dữ liệu tổng hợp, không chạy model MediaPipe trên ảnh/video thật.
- Không có ảnh/video test điện thoại và không có điện thoại trong `fe/tests`; cũng không thực hiện capture từ webcam Sinh viên. Vì vậy chưa đo được false-positive/false-negative thực tế của model mới hay đánh giá tỷ lệ nhận dạng. Cần kiểm thử staging có đồng thuận bằng bộ ảnh/video kiểm soát trước khi coi độ chính xác là đã xác minh.

## Rủi ro và bước kiểm thử thực tế

Temporal confirmation giảm cảnh báo từ một frame nhiễu nhưng có thể bỏ lỡ điện thoại chỉ xuất hiện rất ngắn hoặc bị che giữa các frame. Confidence threshold/model không đổi nên các false positive kéo dài qua nhiều frame và false negative của model vẫn có thể xảy ra. Cảnh báo AI tiếp tục là tín hiệu cần Giảng viên xem xét, không phải kết luận gian lận.

Để kiểm tra thực tế, dùng thiết bị staging và bộ clip được phép sử dụng: một clip có điện thoại đưa vào/ra khung hình, một clip không có điện thoại nhưng có vật thể dễ nhầm, cùng điều kiện ánh sáng/góc camera dự kiến. Bật `?aiDebug=1`, đối chiếu bounding box/score/frame/cooldown với ảnh bằng chứng và bản ghi cảnh báo. Ghi cả detection bỏ sót lẫn cảnh báo sai; không dùng tài khoản hoặc ảnh Sinh viên thật làm fixture.
