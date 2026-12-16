# Hành Trình Thống Nhất

Trò chơi chiến thuật lịch sử 2D bằng tiếng Việt cho học cá nhân và lớp học. **Chơi chiến dịch** mở bản V2.1 với ba chiến dịch, 15 đợt và 45 câu. Các chế độ V1, bản ghi cũ và ôn tập vẫn mở được qua [kho V1](http://127.0.0.1:7974/legacy). Dùng Node 22.20.0, pnpm 11.1.3, Java 21 và PowerShell.

**Bản V2.1 chạy cục bộ** · [Chơi ngay tại 7974](http://127.0.0.1:7974/defense) · [Thư mục chạy và cổng](docs/defense-v2_1/LOCAL_OPERATIONS_VI.md) · [HP, hồi phục và nhịp đợt](docs/defense-v2_1/COMBAT_RULES_AND_TIMING_VI.md) · [Phiên bản](docs/defense-v2_1/VERSIONING_AND_RECOVERY_VI.md) · [Hình ảnh](docs/defense-v2_1/ART_AND_ANIMATION_SPEC_VI.md) · [Lớp học](docs/defense-v2_1/CLASSROOM_VI.md) · [Xem giao tranh 1×](docs/defense-v2_1/reports/COMBAT_VISUAL_REVIEW_VI.md) · [Nghiệm thu](docs/defense-v2_1/reports/FINAL_SYSTEM_ACCEPTANCE_REPORT_VI.md) · [Bằng chứng](docs/defense-v2_1/reports/FINAL_QA_AND_EVIDENCE_INDEX_VI.md)

Cổng 6174 dành cho bản lưu V2.0 khi khởi động riêng. Bản V2.1 dùng thư mục `.local/defense-play21` với cặp 7973 và 7974. Chỉ dùng lệnh khởi động mặc định bên dưới khi cả nhóm cổng mặc định trống. Hướng dẫn và bằng chứng V2.0 được giữ để đối chiếu.

[Khởi động và phục hồi](docs/defense-v2/LOCAL_SETUP_AND_RECOVERY_VI.md) · [Luật và 10 lớp](docs/defense-v2/GAME_DESIGN_AND_RULES_VI.md) · [Các phòng lớp](docs/defense-v2/VERSIONING_AND_MULTIPLAYER_VI.md) · [Biên tập](docs/defense-v2/CMS_AND_QUESTION_AUDIT_VI.md) · [Trạng thái](docs/defense-v2/EXECUTION_STATE.json) · [Chỉ mục nghiệm thu V2](docs/defense-v2/reports/FINAL_QA_AND_EVIDENCE_INDEX_VI.md)

Nội dung mẫu đã được đối chiếu nguồn bằng công cụ, chưa có giảng viên phê duyệt. Đơn vị, bản đồ và chỉ số trong trò chơi được minh họa hư cấu. [Nguồn](docs/content/HISTORICAL_SOURCE_REGISTER.md) · [Quy trình đồ họa](docs/defense-v2/UI_ART_DIRECTION_VI.md) · [Lịch sử thay đổi](CHANGELOG.md).

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd setup:local
pnpm.cmd dev
```

Mở [trang chính](http://127.0.0.1:5173/). Đọc [hướng dẫn cài đặt](docs/local-operations/LOCAL_SETUP_GUIDE.md) và [vận hành](docs/local-operations/LOCAL_OPERATIONS_RUNBOOK.md). Chỉ dùng cục bộ với dữ liệu giả lập. Không dùng thông tin cá nhân thật.

- [Sản phẩm](docs/product/PRODUCT_REQUIREMENTS_DOCUMENT.md) · [luật](docs/game-design/SCORING_AND_GAME_RULES.md) · [giao diện](docs/design-system/UI_UX_DESIGN_SYSTEM.md)
- [Kiến trúc](docs/architecture/SYSTEM_ARCHITECTURE.md) · [dữ liệu](docs/database/DATABASE_DESIGN.md) · [API](docs/api/openapi.yaml) · [quyền](docs/security/PERMISSION_MATRIX.md)
- [Truy vết](docs/qa/REQUIREMENTS_TRACEABILITY_MATRIX.csv) · [kiểm thử API](docs/qa/API_TEST_MATRIX.csv) · [lỗi](docs/qa/DEFECT_REGISTER.csv)

## Chơi V2

- [Hướng dẫn](http://127.0.0.1:5173/defense/tutorial) có một đợt. Chọn khách, đọc câu và xác nhận bằng nút hoặc phím A–D rồi Enter. Chọn một chân dung và bãi trống, xác nhận Bố trí. Nâng cấp hoặc thu hồi trước khi bấm Bắt đầu đợt.
- [Chiến dịch](http://127.0.0.1:5173/defense) giữ tiến độ ở cùng tài khoản. Có thể mở lịch sử, xem lại kết quả hoặc luyện riêng. Đăng nhập trên cùng địa chỉ vì phiên khách không dùng chung giữa hai cổng.
- [Phòng V2](http://127.0.0.1:5173/classroom) cho chủ phòng tạo trận 5 đợt và người học nhập mã. Mã VNR202 đưa về phòng mẫu V1. Dùng trình duyệt riêng cho máy chiếu và từng người chơi.
- [Lưới câu hỏi V2](http://127.0.0.1:5173/admin/defense) nhận tài khoản đúng vai trò trong .local/accounts.json. Không gửi file này hoặc bản xuất dữ liệu qua mạng.

## Chế độ V1 và hồ sơ cũ

**Bản huấn luyện V1** · [Chơi ngay](http://127.0.0.1:5173/tutorial) hoặc [luyện tập](http://127.0.0.1:5173/practice). Không cần tài khoản. Đặt trạm Khôi phục ở ô 1, nâng cấp rồi bắt đầu. Chọn lại ô gần đoạn đường mới sau mỗi chặng. Chế độ này không lưu khi tải lại. Để thử trình duyệt trên bản dựng, giữ preview đang mở và chạy `pnpm.cmd test:gameplay`.

### Chiến dịch

Mở http://127.0.0.1:5173/campaigns và chọn khách hoặc đăng nhập. Chọn chiến dịch để mở khóa theo thứ tự hoặc luyện riêng để thử từng chương. Tại chương cuối dùng Tăng tốc khi chơi thời lượng đầy đủ. Chạy `node tests/campaign.mjs` và `node tests/maps.mjs` với emulator cùng bản preview đang chạy. Chạy `node tests/controls.mjs` với máy chủ dev.

### Hội nghị và ôn tập

Trong chiến dịch, sau chặng 1, 3 và 5 hãy trả lời câu hỏi rồi chọn một thẻ. Vào mục ôn kiến thức để luyện không giới hạn giờ. Chạy `pnpm.cmd test:content` sau `pnpm.cmd build`, sau đó `pnpm.cmd test:study` và `pnpm.cmd test:campaign` khi máy chủ giả lập và preview đang hoạt động. Xem [kiểm toán](docs/content/QUESTION_BANK_AUDIT.md).

## Thể thức và bản ghi

Xem [cách vào phòng, tính điểm và phát lại](docs/architecture/ADR-007-modes.md). Chạy `pnpm.cmd test:mode-api` và `pnpm.cmd test:modes` trên emulator và bản dựng cục bộ. Đặt MODE bằng team, coop, rush, survival hoặc tournament. Đặt REPLAY=yes cho test:campaign để đối chiếu cả thắng và thua.

Trong Hướng dẫn mở Hình ảnh và âm thanh hoặc vào `/settings`. Trong trận nhấn nút loa để bật âm thanh, nút tùy chỉnh để thay cấu hình. Mở hộp thoại không dừng đồng hồ. `pnpm.cmd test:gallery`, `test:art`, `test:lifecycle`, `test:performance`, `test:assets` dùng bản dựng 4173. [Báo cáo hình ảnh](docs/reports/GAMEPLAY_VISUAL_QA_REPORT_VI.md).

## Chạy bản dựng và lớp học

Giữ cửa sổ `dev` mở đến khi năm dịch vụ sẵn sàng. Trong cửa sổ PowerShell thứ hai tại thư mục dự án, chạy

```powershell
pnpm.cmd seed:local
pnpm.cmd build
pnpm.cmd preview:local
```

Mở [bản dựng](http://127.0.0.1:4173/) hoặc [phòng mẫu VNR202](http://127.0.0.1:4173/?room=VNR202). Seed chạy lại được. Dùng phiên khách cho học viên. Với vai trò host, editor, reviewer, spectator hoặc admin, xem thông tin đăng nhập cục bộ trong `.local/accounts.json`. Không chia sẻ tệp này. Tạo phòng mới ở /host để thử lại vòng đời từ đầu, dùng các hồ sơ trình duyệt riêng trên cùng máy cho từng vai trò. QR trỏ về máy đang mở trình duyệt.

Dùng `pnpm.cmd backup:local` trước khi dừng dev bằng Ctrl+C. Bộ kiểm thử có ghi dữ liệu lớp thử. Dùng giả lập riêng khi muốn tái nghiệm thu. `pnpm.cmd qa:verify` chỉ đọc chỉ mục và chứng cứ đã lưu.

## Nghiệm thu V1 trên máy

[Báo cáo toàn hệ thống](docs/reports/FINAL_SYSTEM_ACCEPTANCE_REPORT_VI.md) · [Bằng chứng 00–10](docs/reports/FINAL_QA_AND_EVIDENCE_INDEX_VI.md) · [Ảnh và phim](docs/reports/FINAL_VISUAL_ACCEPTANCE_REPORT_VI.md) · [Bản dựng sạch](docs/reports/SPRINT_10_ACCEPTANCE_REPORT_VI.md) · [Coverage](artifacts/qa/sprint-10/recheck/coverage/index.html). Thư mục artifacts/rc-10 là bản sao thử độc lập, chỉ chạy từ thư mục gốc khi sử dụng bình thường. Chưa thử lớp hoặc thiết bị di động vật lý. Xem [cảnh báo phụ thuộc còn lại](docs/security/SECURITY_ARCHITECTURE.md).

