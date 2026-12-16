# Hành Trình Thống Nhất · Danh mục mỹ thuật phòng thủ

Phiên bản mini-2.3 dùng [bộ giao tranh](combat-asset-manifest.json) và [lịch mới](combat-animation-manifest.json). Giữ nguyên hình và lịch phiên bản mini-2.2. Chỉ dùng tệp nội bộ. Mã nguồn gốc ở trường provenance của [tài sản](asset-manifest.json), cử động ở [lịch khung](animation-manifest.json).

|Mã|Nguồn và cách tạo|Quyền sử dụng trong dự án|Ghi công|
|---|---|---|---|
|OWN-MINI|Phần minh họa gốc do Codex/AI lập trình cho Hành Trình Thống Nhất. Từng tư thế của người, phương tiện và công trình được vẽ theo lớp. Kết xuất bằng Canvas 2D trên Chromium cục bộ, ghép tấm WebP trong suốt. Chân dung dùng cùng mô hình.|Dùng và phân phối cùng sản phẩm cục bộ của dự án. Không dùng gói hình mua ngoài. Chưa cấp phép công khai như bộ tài sản độc lập.|Hành Trình Thống Nhất, minh họa lập trình.|
|OWN-COMBAT|Mười lớp ba cấp, năm họ tám hướng. Vẽ lại theo lớp bằng công cụ nội bộ tools/defense-art/combat.mjs và miniatures.mjs. Dùng lại chân dung, cứ điểm và tranh từ mini-2.2 theo mã gốc. Toàn bộ hình hư cấu mới tạo tại máy bằng Canvas trên Chromium.|Dùng và phân phối cùng sản phẩm cục bộ của dự án. Không nhập gói ngoài, không phân phối độc lập.|Hành Trình Thống Nhất, minh họa lập trình với Codex/AI.|
|V1-PAINT|Tranh nền đã có trong dự án, được tạo bằng công cụ OpenAI imagegen. Ba bề mặt có các mức nén WebP khác nhau. Dùng lại nguyên tệp. Lớp đường, cầu, điểm chọn và hiệu ứng được vẽ trong trò chơi.|Giữ điều kiện của tranh gốc khi dùng trong sản phẩm của dự án. Không xác nhận quyền độc quyền, không tuyên bố là ảnh tư liệu.|Hành Trình Thống Nhất, tranh minh họa có AI hỗ trợ.|

Các phương tiện và tạo hình chỉ là mô hình trò chơi hư cấu. Không lưu câu hỏi, đáp án hoặc thông tin người chơi trong các tệp mỹ thuật.
