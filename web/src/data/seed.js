// Dữ liệu khởi tạo cho phần còn lưu localStorage (cài đặt nhà, nhật ký).
// Nhà và tài khoản đã chuyển lên Firebase (xem store/auth.js).
export function createSeed() {
  return {
    settings: {}, // homeId -> cài đặt; chưa có thì dùng DEFAULT_HOME_SETTINGS
    logs: [],
  }
}
