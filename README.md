# CaloMood – bản logic + PWA + Cloudflare proxy

## Thành phần
- `index.html`: app hoàn chỉnh; CSS gốc được giữ nguyên. `calomood.html` là bản sao cùng nội dung nếu muốn giữ tên file ban đầu.
- `logic.test.cjs`: test Node chạy trực tiếp trên phần logic được nhúng trong `index.html`, dùng mock `fetch`.
- `manifest.json`, `sw.js`, `icons/`: PWA shell và icon.
- `worker.js`, `wrangler.toml`: Cloudflare Worker proxy + KV quota.

## 1. Rà lỗi logic – đúng 3 dòng gắn/chạy
1. Thay file HTML cũ bằng `index.html` (hoặc dùng `calomood.html`); phần CSS trong file không bị thay đổi.
2. Cài Node.js 18+ rồi chạy `node --test logic.test.cjs` trong thư mục này; bộ test hiện tại: **16/16 passed**.
3. Bật/tắt chỉ số bằng `CaloMoodMetrics.set('sodium', false)` hoặc `CaloMoodMetrics.set('sodium', true)`; các trường hợp được lưu trong localStorage.

### Những thay đổi logic
- Gemini gửi key ở `x-goog-api-key` trước; chỉ fallback `?key=` khi fetch header ném lỗi mạng/CORS, không fallback khi nhận HTTP 401/404/429.
- Dùng AbortController chung cho timeout 45 giây và nút Hủy; không retry khi người dùng đã hủy hoặc timeout.
- JSON thiếu dấu đóng/bị cắt giờ bị từ chối rõ ràng; không nhặt object con từ phản hồi lỗi để cộng nhầm vào nhật ký.
- OpenRouter đọc lỗi HTTP có cấu trúc và phân loại 401/404/429.
- Rollover kiểm tra ngày theo UTC ISO, tránh lỗi ở múi giờ Việt Nam; ngày cũ được lưu, ngày mới bắt đầu rỗng, lịch sử giữ tối đa 31 ngày hợp lệ.
- Import/export được tách thành hàm kiểm thử; export không bao gồm API key/model, import ngày khác không ghi đè nhật ký hôm nay.
- Thêm state bật/tắt chỉ số dinh dưỡng; file gốc không có control giao diện cho việc này nên không thêm nút mới. Có thể gọi qua `window.CaloMoodMetrics.set(field, enabled)`.

## 2. PWA – đúng 3 dòng gắn/chạy
1. Đưa `index.html`, `manifest.json`, `sw.js` và thư mục `icons/` cùng cấp lên hosting; icon 192/512 được dựng từ SVG khuôn mặt trong file gốc.
2. Trong `<head>` cần có: `<link rel="manifest" href="./manifest.json">`, `<meta name="theme-color" content="#0f7b6c">`, `<link rel="apple-touch-icon" href="./icons/icon-192.png">` (đã chèn sẵn trong HTML).
3. Chạy app qua HTTPS hoặc localhost; `sw.js` được đăng ký tự động và chỉ cache app shell, không cache POST hay đường dẫn `/scan`/`/api/`.

## 3. Cloudflare Worker proxy – đúng 3 dòng gắn/chạy
1. Tạo KV bằng `npx wrangler kv namespace create RATE_LIMIT_KV`, thay `id` trong `wrangler.toml` và sửa `ALLOWED_ORIGINS` thành domain app thật.
2. Chạy `npx wrangler secret put GEMINI_API_KEY` rồi `npx wrangler deploy`; model mặc định là `gemini-3.5-flash-lite`, có thể đổi qua `GEMINI_MODEL`, quota mặc định 10 lượt/ngày qua `DAILY_LIMIT`.
3. Thay `CALOMOOD_PROXY_URL` trong `index.html` bằng URL Worker kết thúc `/scan`, deploy lại app, sau đó chọn **CaloMood** trong Nhà cung cấp; người dùng cuối không cần API key.

### Payload và giới hạn
Client gửi `POST /scan` với `{ "image": "<base64 JPEG>", "ids": "<device-id>", "note": "..." }`. Worker trả thành công đúng dạng `{ "items": [{ "name": "...", "qty": "...", "kcal": 0, "protein": 0, "carb": 0, "fat": 0, "sodium": 0 }] }`.

KV quota là bộ đếm best-effort vì Cloudflare Workers KV có eventual consistency và không cung cấp thao tác increment nguyên tử. Các request đồng thời sát ngưỡng có thể vượt N một lượng nhỏ; ngoài ra `ids` là ID ẩn danh do trình duyệt giữ, không phải xác thực chống giả mạo. Nếu cần quota tuyệt đối/đối soát thanh toán, chuyển bộ đếm sang Durable Objects hoặc hệ thống lưu trữ có transaction.

## Chạy test
```bash
node --test logic.test.cjs
```
