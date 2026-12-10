# Logic thuần của gateway (không MQTT/Firebase) – tách riêng để test bằng test_logic.py
import time

ROOMS = ('living', 'kitchen')
ROOM_NAMES = {'living': 'Phòng khách', 'kitchen': 'Phòng bếp'}
DEVICE_LABELS = {'light': 'Đèn LED', 'fan': 'Quạt'}
MODE_LABELS = {'auto': 'Tự động', 'manual': 'Thủ công'}
AUTO_ACTOR = 'Tự động (Auto)'
BUTTON_ACTOR = 'Nút trên node'
CMD_WINDOW_S = 5       # state đổi trong 5 giây sau lệnh web/hẹn giờ = do lệnh đó (đã ghi nhật ký), không phải do nút
OFFLINE_AFTER_S = 30   # node gửi sensors ~2 giây/lần; 30 giây không thấy = mất kết nối


class Room:
    """Theo dõi 1 phòng: nhận sensors/state từ ESP32, sinh cảnh báo gas, nhật ký (Auto, nút trên node),
    trạng thái kết nối và số liệu lịch sử."""

    def __init__(self):
        self.state = None
        self.gas = 0
        self.peak = 0
        self.cmd_at = float('-inf')  # lần cuối Pi gửi lệnh xuống node (time.monotonic)
        self.last_seen = None
        self.online = None
        self.samples = []  # sensors nhận được từ lần ghi lịch sử trước

    def on_cmd(self, now=None):
        self.cmd_at = time.monotonic() if now is None else now

    def on_sensors(self, sensors, now=None):
        self.last_seen = time.monotonic() if now is None else now
        self.samples.append(sensors)
        gas = sensors.get('gas')
        if isinstance(gas, (int, float)):
            self.gas = gas
            if self.state and self.state.get('alarm'):
                self.peak = max(self.peak, gas)

    def on_state(self, state, threshold, now=None):
        """Trả về (alert | None, event | None) để ghi lên Firebase."""
        now = time.monotonic() if now is None else now
        prev, self.state = self.state, state
        was, now = bool(prev and prev.get('alarm')), bool(state.get('alarm'))

        alert = None
        if now and not was:
            self.peak = self.gas
            alert = {'event': 'start', 'type': 'gas', 'value': self.gas, 'threshold': threshold}
        elif was and not now:
            alert = {'event': 'end', 'type': 'gas', 'peak': self.peak}

        # Thiết bị đổi khi đang Auto = do PIR. Đổi khi Thủ công / đổi chế độ mà không có lệnh vừa gửi = bấm nút
        # trên node (thao tác trên web đã được web ghi nhật ký)
        event = None
        if prev:
            old, new = prev.get('devices') or {}, state.get('devices') or {}
            changes = [f"{'Bật' if new[d] else 'Tắt'} {label}" for d, label in DEVICE_LABELS.items()
                       if d in old and d in new and old[d] != new[d]]
            mode = state.get('mode')
            mode_changed = mode != prev.get('mode') and mode in MODE_LABELS
            if not mode_changed and mode == 'auto':
                if changes:
                    event = {'actor': AUTO_ACTOR, 'action': ', '.join(changes)}
            elif (mode_changed or changes) and now - self.cmd_at >= CMD_WINDOW_S:
                actions = ([f'Chuyển sang chế độ {MODE_LABELS[mode]}'] if mode_changed else []) + changes
                event = {'actor': BUTTON_ACTOR, 'action': ', '.join(actions)}
        return alert, event

    def check_online(self, now=None):
        """'offline' / 'online' khi node vừa mất / có lại kết nối, không đổi thì None."""
        if self.last_seen is None:
            return None
        now = time.monotonic() if now is None else now
        prev, self.online = self.online, now - self.last_seen < OFFLINE_AFTER_S
        if prev is None or prev == self.online:
            return None
        return 'online' if self.online else 'offline'

    def take_history(self):
        """Nhiệt độ, độ ẩm trung bình + gas cao nhất từ lần gọi trước (None nếu không có số đo)."""
        samples, self.samples = self.samples, []
        out = {}
        for key in ('temperature', 'humidity'):
            vals = [x[key] for x in samples if isinstance(x.get(key), (int, float))]
            if vals:
                out[key] = round(sum(vals) / len(vals), 1)
        gas = [x['gas'] for x in samples if isinstance(x.get('gas'), (int, float))]
        if gas:
            out['gas'] = max(gas)
        return out or None


def clean_cmd(payload):
    """Lệnh từ web (Realtime Database) → payload MQTT hợp lệ, hoặc None nếu sai định dạng."""
    if not isinstance(payload, dict):
        return None
    if payload.get('mode') in ('auto', 'manual'):
        return {'mode': payload['mode']}
    if payload.get('device') in DEVICE_LABELS and isinstance(payload.get('value'), bool):
        return {'device': payload['device'], 'value': payload['value']}
    return None


def node_config(settings):
    """Cài đặt nhà (web) → cấu hình gửi xuống ESP32."""
    settings = settings or {}
    try:
        gas = int(settings.get('gasThreshold', 400))
        off_min = float(settings.get('offDelayMin', 5))
    except (TypeError, ValueError):
        gas, off_min = 400, 5
    return {'gasThreshold': min(4095, max(100, gas)), 'offDelaySec': int(min(120, max(0.1, off_min)) * 60)}


def clean_emails(settings):
    emails = (settings or {}).get('alertEmails') or []
    return [e.strip() for e in emails if isinstance(e, str) and '@' in e][:10]


def new_reminder(seen, alert_id, reminders):
    """Lần "Nhắc nhở" mới của admin trên cảnh báo (Firestore) → trả về lần nhắc đó để gửi email, không có thì None.
    `seen` nhớ số lần nhắc đã xử lý của từng cảnh báo; lần đầu thấy cảnh báo chỉ ghi nhận, không gửi."""
    count = len(reminders or [])
    prev = seen.get(alert_id)
    seen[alert_id] = count
    if prev is None or count <= prev:
        return None
    return reminders[-1]


def due_schedules(settings, hhmm):
    """Các hẹn giờ (Cài đặt nhà) đến giờ hhmm ('07:30'), đã bỏ mục sai định dạng / đang tắt."""
    out = []
    for s in (settings or {}).get('schedules') or []:
        if (isinstance(s, dict) and s.get('enabled', True) and s.get('time') == hhmm and s.get('room') in ROOMS
                and s.get('device') in DEVICE_LABELS and isinstance(s.get('value'), bool)):
            out.append(s)
    return out
