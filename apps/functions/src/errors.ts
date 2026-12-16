export const messages = {
  400: 'Dữ liệu chưa hợp lệ.',
  401: 'Hãy đăng nhập lại để tiếp tục.',
  403: 'Bạn không có quyền truy cập.',
  404: 'Không tìm thấy nội dung.',
  405: 'Phương thức không được hỗ trợ.',
  409: 'Yêu cầu đã thay đổi. Hãy tải lại.',
  429: 'Quá nhiều thao tác. Vui lòng thử lại sau một phút.',
  500: 'Không thể kết nối dịch vụ. Hãy thử lại.',
  503: 'Dịch vụ tạm thời không sẵn sàng. Vui lòng thử lại.',
}
const reasons = {
  removed: 'Bạn đã được mời ra khỏi phòng. Hãy liên hệ giảng viên.',
  password: 'Phòng cần mật khẩu. Hãy kiểm tra lại mật khẩu với giảng viên.',
  started: 'Phòng đã bắt đầu. Chỉ học viên đã có chỗ mới có thể vào lại.',
  ended: 'Phòng đã kết thúc hoặc hết hạn. Hãy xin mã mới từ giảng viên.',
  locked: 'Phòng đang khóa. Vui lòng chờ giảng viên mở khóa.',
  full: 'Phòng đã đủ chỗ. Hãy liên hệ giảng viên.',
  duplicate: 'Biệt danh đã được sử dụng. Hãy chọn biệt danh khác.',
  room: 'Không tìm thấy phòng. Hãy kiểm tra lại mã phòng.',
}
export class Failure extends Error {
  constructor(
    readonly status: keyof typeof messages,
    reason?: keyof typeof reasons,
  ) {
    super(reason ? reasons[reason] : messages[status])
  }
}
