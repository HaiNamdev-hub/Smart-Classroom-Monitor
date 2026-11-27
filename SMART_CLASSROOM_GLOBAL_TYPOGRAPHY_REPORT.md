# Báo cáo chuẩn hóa Typography toàn Frontend

## Phạm vi và kiểm toán

Đã rà các file `.vue`, `.css` và `.scss` trong `fe/src`, cùng `fe/main.js` và `fe/index.html`. Trước khi chỉnh sửa, giao diện dùng đồng thời Inter, Segoe UI và font hệ thống; các khối CSS theo trang ghi đè font toàn cục. Trong các khai báo CSS tìm được có hơn 200 cỡ 11px, hơn 200 cỡ 12px, 123 cỡ 10px, 37 cỡ 9px, 12 cỡ 8px; có 153 khai báo weight 800 và 40 khai báo weight 900. Các con số này giải thích vì sao nhiều nhãn và metadata khó đọc, nhất là trên giao diện giám sát dày thông tin.

## Những gì đã thay đổi

- Thêm `fe/src/styles/typography.css`, được import ngay sau Bootstrap từ `fe/src/main.js`.
- Thêm Be Vietnam Pro với `font-display: swap` qua Google Fonts trong `fe/index.html`, chỉ tải các weight 400, 500, 600 và 700. Không tìm thấy font WOFF2/package cục bộ trong Frontend; vì vậy cần truy cập Google Fonts để dùng đúng font. Hệ thống vẫn có fallback hệ điều hành nếu font ngoài không tải được.
- Chuẩn hóa font Inter/Segoe UI viết riêng thành `--font-family-base` trên layout, đăng nhập, Admin, Giảng viên và Sinh viên. Giữ nguyên `monospace` ở vùng debug và `inherit` ở phần tử cần kế thừa.
- Thêm token cỡ chữ `xs` đến `5xl`, weight 400–700 và line-height tight/normal/relaxed; dùng `rem` để tôn trọng cỡ chữ gốc của trình duyệt.
- Trong 37 file style hiện hữu, thay cỡ 8–12px bằng token tối thiểu 12px; thay các cỡ phổ biến 13, 14, 15, 16, 18, 20, 24, 28 và 32px bằng token tương ứng. Chuẩn hóa weight 650/750/800/850/900 về thang weight 600/700.
- Ưu tiên màn hình thi tại `fe/src/components/SinhVien/LamBaiKiemTra/index.vue`: câu hỏi 17px/weight 500, đáp án 16px, nội dung 15px, nút 14px, hướng dẫn giám sát tối thiểu 14px và line-height nội dung thoáng hơn.

Các file style đã chuẩn hóa ngoài `fe/src/styles/typography.css`:

`fe/src/layout/wrapper/{admin,lecturer,index}.vue`; `fe/src/components/Auth/DangNhap/index.vue`; các trang Admin `QLKhoa`, `QLLopHoc`, `QLNguoiDung`, `QLNganh`, `QLVaiTro`, `TrangChu`; các trang Giảng viên `AnhManHinh`, `BaiNop`, `BaiTap/{CauHinhTronDe,HinhThucKiemTra,LichKiemTra,TaoBaiKiemTra,index}`, `BaoCaoKyThi`, `CanhBao/{CanhBaoCamera,index}`, `Diem`, `GiamSatThi/{StudentCamera,index}`, `HoatDong`, `LopHoc`, `PhienGiamSat`, `ThanhVienLop`, `TrangChu`; các trang Sinh viên `BaiNop`, `BaiTap`, `Diem`, `LamBai`, `LamBaiKiemTra/{GiamSatCamera,index}`, `LopHoc`, `ThongTinCaNhan`, `TrangChu`.

Không sửa Backend, database, API hay logic nghiệp vụ. Cấu trúc và giá trị màu của từng trang được giữ lại; thay đổi chỉ nhắm vào typography.

## Tokens

| Token | Giá trị |
|---|---:|
| `--font-size-xs` / `sm` / `md` | 12 / 13 / 14px |
| `--font-size-base` / `lg` | 15 / 16px |
| `--font-size-xl` / `2xl` | 18 / 20px |
| `--font-size-3xl` / `4xl` / `5xl` | 24 / 28 / 32px |
| `--font-weight-normal` / `medium` / `semibold` / `bold` | 400 / 500 / 600 / 700 |
| `--line-height-tight` / `normal` / `relaxed` | 1.3 / 1.5 / 1.7 |

## Readability và responsive

- Các khai báo chữ 8–11px đã được loại khỏi CSS component; metadata nhỏ nhất là 12px.
- Giữ `font-size: 100%` ở `html`, không khóa khả năng phóng to của trình duyệt; controls kế thừa font thống nhất. Placeholder được đặt 13px.
- Đã rà các breakpoint hiện có nhưng không có browser automation/browser khả dụng trong phiên này để kiểm tra trực quan tại các viewport 1920×1080, 1536×864, 1366×768, 1280×720, 1024×600, 768×1024, 390×844 và zoom 100–200%. Không có ảnh before/after; không tuyên bố responsive E2E PASS.
- Chưa đo contrast ratio bằng trình duyệt. Màu giao diện hiện hữu được giữ nguyên, nên cần kiểm tra contrast thực tế riêng, đặc biệt với chữ xám nhỏ trên dark theme.

## Hiệu năng và giới hạn

Font được tải từ Google Fonts với bốn weight và `display=swap`; preconnect giảm thời gian bắt đầu kết nối nhưng vẫn có request ngoài và phụ thuộc mạng/chính sách CSP. Không có font nhị phân mới được đóng gói vào bundle. Cần cân nhắc self-host WOFF2 có giấy phép phù hợp nếu triển khai yêu cầu không tải tài nguyên bên thứ ba. Build không cung cấp phép đo mạng thực tế hoặc layout shift trong browser.

## Kiểm thử

- `npm run test:unit`: **PASS, 18/18**.
- `npm run build`: **không chạy được theo lệnh chuẩn** do Vite gặp `EPERM` khi mở file timestamp trong `fe/node_modules/.vite-temp/`.
- Build thay thế `npx vite build --configLoader runner --outDir ../.tmp-global-typo-build --emptyOutDir`: **PASS**, Vite 6.4.3, 186 modules transformed. Output được tạo tại thư mục tạm ở root repo.
- `git diff --check`: **PASS** (chỉ có cảnh báo line ending của file khác đang được chỉnh sửa; không phát hiện whitespace error).
- Browser UI, computed style, zoom, screenshot, accessibility/contrast automation: **chưa chạy**.

## Rollback

Để hoàn tác riêng phần typography, bỏ import `./styles/typography.css` khỏi `fe/src/main.js`, bỏ các link Google Fonts khỏi `fe/index.html`, xóa `fe/src/styles/typography.css`, rồi khôi phục các thay đổi khai báo `font-family`, `font-size` và `font-weight` trong các khối `<style>` Vue đã liệt kê. Không dùng lệnh reset toàn repository vì workspace có các thay đổi độc lập khác.
