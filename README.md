CaloMood
Ứng dụng web (PWA) chụp ảnh món ăn và ước tính calo/dinh dưỡng bằng AI, hiển thị mặt cảm xúc theo mức độ bám mục tiêu trong ngày.
Tính năng chính
Chụp hoặc chọn ảnh món ăn: hỗ trợ mở camera trực tiếp (`getUserMedia`, có fallback chọn/chụp ảnh từ máy nếu thiếu HTTPS hoặc không có camera), nén ảnh xuống JPEG ~0.75 và tối đa `1024px` trước khi gửi.
Ước tính calo & vi chất bằng AI: nhận diện món, khẩu phần và các chỉ số:
Mục tiêu: Đạm (`g`), Tinh bột (`g`), Chất béo (`g`), Chất xơ (`g`).
Giới hạn: Natri (`mg`), Đường thêm vào (`g`), Béo bão hòa (`g`), Cholesterol (`mg`).
Mặt cảm xúc & thanh mục tiêu: tính theo mục tiêu calo ngày (`500–6000 kcal`) và sai số cho phép (`±5%`, `±10%`, `±15%`).
Tính lại theo ghi chú: nhập thêm bối cảnh (ví dụ: "ít cơm") để AI ước tính lại kết quả của lần quét gần nhất.
Nhật ký & lịch sử 7 ngày: sửa/xóa từng món, xóa hết (xác nhận 2 bước), tự động chuyển tổng ngày cũ sang lịch sử (giữ tối đa 31 ngày).
Đa nhà cung cấp AI:
Gemini API (mặc định: `gemini-3.5-flash-lite`)
OpenRouter (mặc định: `google/gemini-3.1-flash-lite`)
CaloMood (proxy qua Cloudflare Workers — cần cấu hình `PROXY_URL` trong code)
Lưu trữ cục bộ & JSON: dữ liệu lưu trong `localStorage` (`calomood.cam.v1`), hỗ trợ xuất/nhập file JSON (không kèm API key) và dán JSON thủ công.
Cấu trúc thư mục (dự kiến cho repo)
```text
.
├── calomood_ch_p_nh_t_nh_calo_b_ng_ai.html  # hoặc đổi tên thành index.html
├── manifest.json
├── sw.js
├── icon-192.png
└── README.md
```
Chạy thử & triển khai
Vì app dùng camera và Service Worker, nên chạy qua HTTP server (hoặc HTTPS khi deploy), không mở trực tiếp bằng `file://`.
```bash
# Ví dụ với Python
python3 -m http.server 8080
```
Cấu hình AI
Vào Cài đặt → AI và API key.
Chọn nhà cung cấp (Gemini API, OpenRouter, hoặc CaloMood).
Dán API key (nếu dùng Gemini/OpenRouter). Key chỉ lưu trên trình duyệt của bạn.
Nếu dùng chế độ CaloMood, cập nhật hằng số `PROXY_URL` (hiện đang là placeholder `https://calomood-proxy.<TEN-SUBDOMAIN>.workers.dev/scan`).
Hạn chế & lưu ý
Độ chính xác: số liệu do AI ước tính từ ảnh nên chỉ mang tính tham khảo, dễ sai lệch với món nhiều nước dùng, gia vị hoặc khẩu phần khuất.
Không thay thế tư vấn y khoa: đặc biệt khi theo dõi natri, đường, cholesterol hoặc bệnh lý nền.
Quyền riêng tư: ảnh được gửi trực tiếp tới nhà cung cấp AI (hoặc proxy) bạn chọn; file xuất JSON không bao gồm API key.
