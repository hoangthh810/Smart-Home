# Đồ án 2 – Hệ thống giám sát và quản lý nhà thông minh

Sinh viên: Tống Hữu Huy Hoàng. Giao tiếp với người dùng bằng **tiếng Việt**.

## Tổng quan

Hệ thống nhà thông minh giám sát môi trường và trạng thái các phòng theo thời gian thực; người dùng điều khiển thiết bị qua Web (responsive, không làm app riêng).

```
2 x ESP32 --MQTT (LAN)--> Raspberry Pi 5 (Gateway)            <--> Firebase <--> Web
                          ├─ Mosquitto (MQTT Broker)               ├─ Realtime Database
                          └─ Chương trình Python (cầu nối):        ├─ Firestore
                             MQTT <-> Firebase, logic Auto,        └─ Authentication
                             cảnh báo gas, gửi Gmail (SMTP)
```

- MQTT chỉ dùng giữa ESP32 và Pi. Web chỉ đọc/ghi Firebase → xem được từ ngoài LAN; Pi cần Internet.
- **Realtime Database**: dữ liệu trực tiếp (số đo mới nhất, trạng thái thiết bị, lệnh điều khiển) – vì cảm biến gửi ~2 giây/lần, không ghi vào Firestore.
- **Firestore**: nhà, tài khoản, cài đặt, cảnh báo, nhật ký.
- **Firebase Authentication**: đăng nhập. Admin tạo tài khoản người khác cần Admin SDK → chạy trên Pi.
- **Gmail**: đích đến là Pi gửi qua SMTP + App Password (không dùng Cloud Functions để khỏi cần gói Blaze). **Tạm thời** (chưa có Pi) web gửi trực tiếp qua **EmailJS** (nối Gmail) – `services/mail.js`.
- **Tạm thời bỏ qua Pi**: web làm việc thẳng với Firebase. Admin cấp tài khoản bằng app Firebase phụ (`secondaryAuth`) để không bị đăng xuất; web không xoá được tài khoản Auth / đổi mật khẩu người khác (cần Admin SDK) → xoá = xoá hồ sơ Firestore, cấp lại mật khẩu = email đặt lại của Firebase.
- Không làm backend FastAPI/SQLite nữa.

| Phòng | Cảm biến | Thiết bị |
|---|---|---|
| Phòng khách (`living`) | DHT22, PIR, LCD | Đèn LED, quạt mini |
| Phòng bếp (`kitchen`) | DHT22, MQ-2, PIR, LCD | Đèn LED, quạt mát (KHÔNG phải quạt hút), buzzer |

- **Đã bỏ** (người dùng chốt 19/11/2026): đo điện năng / tiền điện EVN (INA219) và cường độ ánh sáng (BH1750).
- Raspberry Pi 5 chạy Raspberry Pi OS.

## Quy tắc nghiệp vụ (đã chốt với người dùng – không tự ý thay đổi)

- **Manual/Auto áp dụng theo PHÒNG**, không theo từng thiết bị.
- **Auto**: PIR có người → bật đèn + quạt; không còn người sau X phút (người dùng cài) → tắt.
- **"Có người"** = có chuyển động trong ~5 giây gần nhất: PIR tự giữ ~3 giây (núm Tx vặn nhỏ nhất) + node giữ thêm 2 giây (`PRESENCE_HOLD_MS`), tránh nhấp nháy khi PIR rớt LOW ngắn; đổi trạng thái là node gửi lên ngay.
- **Manual**: người dùng bật/tắt đèn, quạt bằng nút trên web; PIR không điều khiển gì nhưng vẫn gửi lên để web hiển thị "Có người/Không có". Buzzer do hệ thống điều khiển.
- **3 nút điều khiển tại chỗ** (thầy yêu cầu 02/12/2026, cả 2 node): ĐÈN = D19, QUẠT = D18, CHẾ ĐỘ = TX2 (GPIO17), `INPUT_PULLUP`; test `t15_nut_dieu_khien`. Bấm Đèn/Quạt = đảo trạng thái, **đang Tự động thì tự chuyển sang Thủ công**; đang báo gas thì khoá 2 nút này; nút Chế độ (bấm nhả) = Tự động ↔ Thủ công. **Giữ CHẾ ĐỘ 3 giây = cài ID node** (thầy yêu cầu 10/12/2026): ĐÈN tăng, QUẠT giảm (1–10, vòng), bấm CHẾ ĐỘ để lưu, 20 giây không bấm thì huỷ. Pi ghi nhật ký thao tác bằng nút (actor "Nút trên node": state đổi mà 5 giây trước không có lệnh từ web/hẹn giờ).
- **Nút SET (D32) không điều khiển đèn/quạt**: mỗi lần bấm ID node tăng 1, quá 10 quay về 1 (tự lưu flash, LCD hiện ID + trạng thái mạng); **giữ SET 5 giây** = chế độ cài đặt: node phát WiFi `SmartHome-…`, máy tính/điện thoại vào `192.168.4.1` nhập WiFi (2 mạng), ID nhà, Pi (không làm app). ID nhà chỉ admin xem ở Nhà & tài khoản (đã bỏ thẻ "Lắp đặt thiết bị" bên user). ID (1–10) hiện trên LCD và gửi lên web (`state.nodeId`), web hiện "Node #01" ở thẻ phòng.
- **Mất kết nối node**: web hiện "Mất kết nối" khi quá 20 giây không có số liệu mới (theo `ts` Pi ghi); Pi ghi nhật ký khi node mất/có lại kết nối (30 giây).
- **Hẹn giờ** (Cài đặt nhà, lặp hằng ngày, giờ Việt Nam): Pi đến giờ gửi `{mode: manual}` rồi `{device, value}`, ghi nhật ký "Hẹn giờ"; đang báo gas thì bỏ qua. Không chạy ở chế độ giả lập.
- **Lịch sử cảm biến**: Pi ghi mỗi 10 phút (TB nhiệt độ, độ ẩm, gas cao nhất) vào `homes/{id}/history`; trang Lịch sử có biểu đồ 24 giờ/7 ngày và xuất CSV.
- Ngưỡng nhiệt độ, độ ẩm **chỉ để hiển thị**, không ảnh hưởng Auto.
- **Gas vượt ngưỡng**: buzzer kêu + popup cảnh báo trên web + gửi Gmail. Đèn/quạt **giữ nguyên trạng thái** và tạm khoá điều khiển (tránh tia lửa điện).
- Giá trị `gas` = **chỉ số ADC của MQ-2 (0–4095), không phải ppm** (không hiệu chuẩn được ppm thật). Đo thực tế: không khí sạch ~0–50, xả gas bật lửa ~1000–2400; ngưỡng mặc định 400.
- Popup gas không tự tắt: user bấm "Tôi đã biết" (xác nhận) hoặc "Ẩn tạm" (hiện lại khi admin nhắc). Admin bấm "Nhắc nhở" → Pi gửi lại Gmail tới danh sách email nhận cảnh báo của nhà.

## Phân quyền

- **Nhiều nhà** (multi-home); **1 nhà có nhiều tài khoản thành viên**, dùng chung thiết bị, cài đặt. Nhật ký ghi ai làm gì.
- **User**: xem/điều khiển nhà mình, tự đặt ngưỡng gas, thời gian tự tắt, ngưỡng hiển thị, danh sách email nhận cảnh báo.
- **Admin**: quản lý nhà & tài khoản (thêm/sửa/khoá/xoá), **cấp tài khoản** (mật khẩu ngẫu nhiên, gửi Gmail tên đăng nhập + mật khẩu cho user) và **cấp lại mật khẩu** (gửi Gmail), thống kê (số user, user mới theo tháng, cảnh báo), xem cảnh báo mọi nhà và bấm **"Nhắc nhở"** (gửi lại email + hiện lại popup bên user).
- Admin KHÔNG chỉnh ngưỡng/cài đặt của từng nhà.

## Công nghệ

- **Web** (`web/`): React 19 + Vite + TailwindCSS v4 + Recharts + zustand + react-router-dom + lucide-react. JavaScript (không TypeScript).
- **Gateway** (`gateway/`): Python trên Pi 5 (paho-mqtt + firebase-admin + smtplib), Mosquitto. Hướng dẫn cài: `gateway/README.md`. Test logic: `python gateway/test_logic.py`.
- **Firmware** (`hardware/esp32/`, PlatformIO): test linh kiện `src/test/`, firmware chính `src/node/node.cpp` dùng chung 2 phòng (env `node_phong_khach`; env `node_phong_bep` thêm `-D NODE_KITCHEN` = MQ-2 + còi; cấu hình `include/secrets.h` không commit).
- **Dữ liệu**: Firebase JS SDK. **Đã chuyển**: đăng nhập (Auth, bằng email), `users/{uid}`, `homes/{id}` (Firestore) – `store/auth.js`; **cảnh báo** `alerts/{id}` (Firestore, Pi tạo + gửi Gmail, web giả lập thì web tạo; `store/auth.js` đồng bộ vào `useDb.alerts`). **cài đặt** `settings/{homeId}` (thành viên sửa, Pi đọc), **nhật ký** `homes/{id}/logs` (web ghi thao tác người dùng, Pi ghi thao tác hệ thống; giả lập thì web ghi hết), **lịch sử cảm biến** `homes/{id}/history` (Pi ghi). Dữ liệu cảm biến: Realtime Database qua Pi nếu có `VITE_FIREBASE_DATABASE_URL`, không thì giả lập (`services/simulator.js`).
- Cấu hình trong `web/.env.local` (không commit, mẫu ở `.env.example`). Luật bảo mật Firestore: `firebase/firestore.rules` (dán vào Console → Firestore → Rules).

## Lệnh

```bash
cd web
npm run dev     # http://localhost:5173 (host: true → truy cập được từ LAN)
npm run build   # luôn chạy để kiểm tra sau khi sửa code
```

Đăng nhập bằng email trên Firebase. Admin gốc = UID trong `VITE_BOOTSTRAP_ADMIN_UID` (lần đầu đăng nhập tự tạo hồ sơ admin); tài khoản user do admin cấp ở trang Nhà & tài khoản.

## Cấu trúc `web/src`

```
data/constants.js      Phòng, thiết bị, cài đặt mặc định
data/seed.js           Dữ liệu mẫu
store/db.js            Cài đặt nhà (useHomeSettings), nhật ký, cảnh báo – Firestore (auth.js đồng bộ vào)
store/auth.js          Firebase Auth + hồ sơ, danh sách nhà/tài khoản (onSnapshot); mỗi tab 1 phiên
store/live.js          Trạng thái realtime + toast
services/realtime.js   Lớp kết nối MQTT (hiện là MockClient)
services/simulator.js  Giả lập 2 ESP32 + logic Auto của Pi
services/firebase.js   Khởi tạo Firebase, app phụ tạo tài khoản, dịch mã lỗi sang tiếng Việt
services/accounts.js   Admin: tạo/sửa/xoá nhà và tài khoản, gửi email đặt lại mật khẩu
services/mail.js       Gửi email qua EmailJS (thư cấp tài khoản)
hooks/                 useRealtime, useRoomControl
utils/                 format
components/            Layout, ui (StatCard, Modal, Toggle, Tabs...), RoomWidgets, SensorChart, GasAlertModal, Toasts
pages/user/            Dashboard, Room, History, HomeSettings
pages/admin/           AdminDashboard, AdminUsers, AdminAlerts
pages/                 Landing (giới thiệu sản phẩm), Login, Account (dùng chung)
components/landing/    BrandMark (logo), HeroEmblem, effects (hiệu ứng cuộn/chữ)
```

## MQTT topic

| Topic | Hướng | Payload |
|---|---|---|
| `smarthome/{homeId}/{room}/sensors` | ESP32 → Web | `{temperature, humidity, gas (chỉ bếp), presence}` |
| `smarthome/{homeId}/{room}/state` | ESP32 → Web | `{nodeId, mode, devices: {light, fan, buzzer}, alarm}` |
| `smarthome/{homeId}/{room}/cmd` | Web → Pi/ESP32 | `{mode}` hoặc `{device, value}` |
| `smarthome/{homeId}/{room}/event` | Giả lập → Web | `{actor, action}` (dữ liệu thật: Pi ghi thẳng nhật ký Firestore) |
| `smarthome/{homeId}/{room}/alert` | Pi → Web | `{event: start\|end, type: 'gas', ...}` |
| `smarthome/{homeId}/{room}/config` | Pi → ESP32 | `{gasThreshold, offDelaySec}` (retained) |

Web ↔ Pi qua Realtime Database: `live/{homeId}/{room}/{sensors|state|alert}` (Pi ghi, kèm `ts`), `cmd/{homeId}/{room}` (web ghi), `members/{homeId}/{uid}` (Pi đồng bộ từ Firestore `users`, luật `firebase/database.rules.json` dựa vào đây). Auto + cảnh báo gas chạy **trên ESP32** (mất mạng vẫn an toàn); Pi sinh `alert` + nhật ký từ thay đổi `state`, ghi cảnh báo vào Firestore `alerts`, gửi Gmail, đọc cài đặt từ Firestore `settings`; nghe `alerts` để gửi lại Gmail khi admin nhắc nhở.

Khi đổi topic/payload phải cập nhật cả bảng này, `web/README.md`, `services/realtime.js`, `gateway/` và firmware `hardware/esp32/src/node/`.

## Quy ước code

- Toàn bộ giao diện **thuần tiếng Việt**; comment trong code viết tiếng Việt, ngắn gọn.
- Route tiếng Việt không dấu: `/` landing, `/dang-nhap`, app user dưới `/nha` (`/nha/phong/:roomId`, `/nha/dien-nang`...), admin dưới `/admin`. Trang chính sau đăng nhập lấy từ `homePathOf()` trong `store/auth.js`.
- Phong cách landing/đăng nhập (tham khảo bima.framer.media): nền `bg-night` (#000319), font `font-display` (Plus Jakarta Sans), tiêu đề chữ gradient `text-grad` / `text-grad-warm`, nhãn `eyebrow` dạng `[ ... ]`, thẻ `glass-card`, `HeroEmblem` (ô kính logo + cảm biến bay quanh) ở hero, ở trang đăng nhập dùng `HeroEmblem center={false} inner={false}` cho cảm biến bay quanh form, tia sáng tĩnh góc trái. Hiệu ứng trong `components/landing/effects.jsx` (Reveal, BlurWords, Scramble, ScrollWords, useScrollFrame). Lưu ý: không đặt `text-grad` lên phần tử cha của chữ có animation – gán cho từng từ.
- Hiệu năng hiệu ứng: chỉ animate `transform`/`opacity`; không animate `filter: blur`, không xoay phần tử có blur/mix-blend; hiệu ứng theo cuộn cập nhật style qua ref trong `useScrollFrame`, không `setState` mỗi khung hình; phần tự nhảy số tách thành component nhỏ.
- Logo: `LogoIcon` (mái nhà + sóng tín hiệu, gradient tím→cam) trong `components/landing/BrandMark.jsx`; favicon `public/favicon.svg` cùng thiết kế.
- Số thập phân hiển thị dấu phẩy (29,5 °C).
- Giao diện sáng/tối trong app: `store/theme.js` + nút ở header (`Layout.jsx`) bật class `.dark` trên `<html>` (gỡ khi rời app). Chế độ tối KHÔNG dùng `dark:` từng chỗ mà đổi biến màu Tailwind trong khối `.dark` ở `index.css` (slate đảo ngược, nền nhạt `*-50/100` thành màu trong suốt, chữ `*-600/700/800` sáng lên). Nền thẻ/ô nhập dùng `var(--surface)`. Khi viết trang mới: dùng màu slate/ tint như các trang hiện có; overlay dùng `bg-black/50` (không dùng `bg-slate-900/..`); nút trắng cố định dùng `bg-[#fff]`.
- Style bằng Tailwind utility; class dùng chung (`card`, `btn-primary`, `input`, `label`...) khai báo bằng `@utility` trong `src/index.css`.
- Component UI nhỏ tái sử dụng đặt trong `components/ui.jsx` trước khi tạo file mới.
- Trang không gọi trực tiếp simulator; mọi lệnh đi qua `sendCommand()` trong `services/realtime.js` (để thay MQTT thật không phải sửa giao diện).
- Thao tác của người dùng lên thiết bị phải ghi nhật ký (`db.addLog`) – xem `hooks/useRoomControl.js`.
- Responsive: kiểm tra ở bề rộng điện thoại (~390px), không tràn ngang.

## Tiến độ

- [x] Giai đoạn 1: Web tĩnh với dữ liệu giả lập (xong 28/10/2026)
- [x] Project Firebase `smart-home-9efb8`; đăng nhập + nhà + tài khoản trên Firebase, admin cấp tài khoản + gửi Gmail (EmailJS) (29/10/2026)
- [x] Bỏ điện năng/EVN và ánh sáng khỏi web + firmware (19/11/2026)
- [x] Cảnh báo gas lên Firestore, admin "Nhắc nhở" gửi lại Gmail qua Pi (code 10/12/2026, chưa chạy thật trên Pi)
- [x] Cài đặt, nhật ký, lịch sử cảm biến lên Firestore; trạng thái kết nối node, nhật ký nút trên node, hẹn giờ, xuất CSV, thống kê cảnh báo theo nhà (code 10/12/2026)
- [ ] Gateway Python trên Pi 5: Mosquitto, cầu nối MQTT <-> Firebase, cảnh báo gas, gửi Gmail (chạy thật trên Pi 05/11/2026, chưa điền Gmail App Password); còn: tạo tài khoản (Admin SDK)
- [ ] Firmware ESP32 theo topic ở trên: node phòng bếp chạy thật 05/11/2026 (WiFi → MQTT → Pi OK); node phòng khách code xong 19/11/2026, chưa chạy thật. "Công cụ giả lập" ở trang Phòng tự ẩn khi dùng dữ liệu thật

## Quản lý file này

- Giữ CLAUDE.md **dưới 200 dòng**. Khi vượt quá, tách các mục chi tiết sang `.claude/rules/*.md` (mỗi file 1 chủ đề, ví dụ `business-rules.md`, `mqtt.md`, `web-conventions.md`, `backend.md`), có thể thêm frontmatter `paths:` để chỉ nạp khi làm việc với thư mục tương ứng; ở đây chỉ để lại tóm tắt + liên kết.
- Cập nhật mục **Tiến độ** và **Quy tắc nghiệp vụ** mỗi khi người dùng chốt thay đổi.
