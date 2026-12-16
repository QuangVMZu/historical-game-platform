# An Bình · Hành trình Triết học V2.4

Dùng Node 22.20+ (nhánh 22), pnpm 11.1.3 và `pnpm install --frozen-lockfile`.
Chạy `pnpm run ci:web`, `pnpm run build:web:online`, `pnpm run stage:web:online`.
Pull request vào main chỉ kiểm tra. Push hoặc workflow_dispatch trên main dùng đúng gói tĩnh đã kiểm tra để phát hành qua môi trường production. Chỉ thư mục .release/web được chuyển tới Vercel. Cần cấu hình PUBLIC_WEB_ORIGIN và các secret VERCEL_TOKEN, VERCEL_PROJECT_ID, VERCEL_ORG_ID.
Bản LIVE cần API_ORIGIN HTTPS và ORIGIN_SECRET riêng ở Vercel. Khi chưa kết nối dùng FRONTEND_ONLY trong config/online.json.

Máy Windows cần ngân hàng được duyệt tại `.local/mln131/bank.json`, quyền ghi SQLite và Funnel riêng. Chạy `pnpm.cmd online:prepare`, `pnpm.cmd online:staff`, `pnpm.cmd online:doctor`, `pnpm.cmd online:start`. Đặt upstream riêng trong keys.json và khớp giá trị proof với ORIGIN_SECRET bằng kênh bảo mật. Không chia sẻ tệp này. Theo dõi qua `online:status`, xuất trước khi đóng phòng và chạy `online:stop`. Phòng chỉ có trong RAM, tự xóa sau 2 giờ từ khi chốt hoặc 2 giờ không hoạt động. Không lưu tự động.
Chế độ ngoại tuyến riêng vẫn dùng v23:start và v23:stop cùng dữ liệu gốc, Firebase Emulator và Java. Cần tự cung cấp các tệp lịch sử tại content/history/private và content/defense/demo.json. Git không cung cấp dữ liệu riêng.
