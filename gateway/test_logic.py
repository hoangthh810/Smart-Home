# Chạy: python test_logic.py (không cần cài thư viện)
from logic import AUTO_ACTOR, BUTTON_ACTOR, Room, clean_cmd, clean_emails, due_schedules, new_reminder, node_config


def state(alarm=False, mode='auto', light=False, fan=False):
    return {'nodeId': 2, 'mode': mode, 'devices': {'light': light, 'fan': fan, 'buzzer': alarm}, 'alarm': alarm}


def test_gas_alert_start_end_with_peak():
    r = Room()
    assert r.on_state(state(), 400) == (None, None)
    r.on_sensors({'gas': 900})
    alert, _ = r.on_state(state(alarm=True), 400)
    assert alert == {'event': 'start', 'type': 'gas', 'value': 900, 'threshold': 400}
    r.on_sensors({'gas': 2300})
    r.on_sensors({'gas': 1200})
    assert r.on_state(state(alarm=True), 400) == (None, None)  # vẫn đang báo → không tạo cảnh báo mới
    alert, _ = r.on_state(state(), 400)
    assert alert == {'event': 'end', 'type': 'gas', 'peak': 2300}


def test_alarm_already_on_when_gateway_starts():
    r = Room()
    r.on_sensors({'gas': 700})
    alert, event = r.on_state(state(alarm=True), 400)
    assert alert['event'] == 'start' and event is None


def test_auto_event_only_in_auto_mode():
    r = Room()
    r.on_state(state(), 400)
    _, event = r.on_state(state(light=True, fan=True), 400)
    assert event == {'actor': AUTO_ACTOR, 'action': 'Bật Đèn LED, Bật Quạt'}
    r.on_cmd()
    r.on_state(state(mode='manual', light=True, fan=True), 400)
    _, event = r.on_state(state(mode='manual', light=False, fan=True), 400)
    assert event is None  # vừa có lệnh từ web: web đã ghi nhật ký


def test_button_event():
    r = Room()
    r.on_state(state(), 400, now=0)
    # bấm nút Đèn khi đang Auto: node tự chuyển Thủ công rồi bật đèn
    _, event = r.on_state(state(mode='manual', light=True), 400, now=100)
    assert event == {'actor': BUTTON_ACTOR, 'action': 'Chuyển sang chế độ Thủ công, Bật Đèn LED'}
    _, event = r.on_state(state(mode='manual', light=True, fan=True), 400, now=110)
    assert event == {'actor': BUTTON_ACTOR, 'action': 'Bật Quạt'}
    r.on_cmd(now=200)  # lệnh web → state đổi ngay sau đó không phải do nút
    _, event = r.on_state(state(mode='manual', light=False, fan=True), 400, now=201)
    assert event is None
    _, event = r.on_state(state(mode='manual', light=False, fan=True), 400, now=300)
    assert event is None  # gửi lại state định kỳ, không đổi gì


def test_online_and_history():
    r = Room()
    assert r.check_online(now=0) is None  # chưa từng thấy node
    r.on_sensors({'temperature': 30, 'humidity': 70, 'gas': 50}, now=0)
    r.on_sensors({'temperature': 31, 'humidity': 71, 'gas': 900}, now=2)
    assert r.check_online(now=5) is None  # lần đầu: chỉ ghi nhận
    assert r.check_online(now=40) == 'offline'
    assert r.check_online(now=50) is None
    assert r.take_history() == {'temperature': 30.5, 'humidity': 70.5, 'gas': 900}
    assert r.take_history() is None
    r.on_sensors({'temperature': 30}, now=60)
    assert r.check_online(now=61) == 'online'


def test_due_schedules():
    ok = {'id': 'a', 'room': 'living', 'device': 'fan', 'value': False, 'time': '23:00', 'enabled': True}
    settings = {'schedules': [ok, {**ok, 'enabled': False}, {**ok, 'device': 'buzzer'}, {**ok, 'time': '22:00'}, 'x']}
    assert due_schedules(settings, '23:00') == [ok]
    assert due_schedules(None, '23:00') == []


def test_clean_cmd():
    assert clean_cmd({'mode': 'manual', 'ts': 1}) == {'mode': 'manual'}
    assert clean_cmd({'device': 'fan', 'value': True}) == {'device': 'fan', 'value': True}
    assert clean_cmd({'device': 'buzzer', 'value': True}) is None  # buzzer do hệ thống điều khiển
    assert clean_cmd({'device': 'fan', 'value': 'yes'}) is None
    assert clean_cmd({'simulate': 'gasLeak'}) is None
    assert clean_cmd('abc') is None


def test_node_config_and_emails():
    assert node_config({'gasThreshold': 400, 'offDelayMin': 5}) == {'gasThreshold': 400, 'offDelaySec': 300}
    assert node_config({'gasThreshold': 99999, 'offDelayMin': 'x'}) == {'gasThreshold': 400, 'offDelaySec': 300}
    assert node_config({'gasThreshold': 99999, 'offDelayMin': 0}) == {'gasThreshold': 4095, 'offDelaySec': 6}
    assert node_config(None) == {'gasThreshold': 400, 'offDelaySec': 300}
    assert clean_emails({'alertEmails': [' a@b.vn ', 'sai', 3]}) == ['a@b.vn']


def test_new_reminder():
    seen = {}
    assert new_reminder(seen, 'a1', [{'by': 'Admin'}]) is None  # lúc gateway khởi động: chỉ ghi nhận
    assert new_reminder(seen, 'a1', [{'by': 'Admin'}]) is None  # không có lần nhắc mới
    assert new_reminder(seen, 'a1', [{'by': 'Admin'}, {'by': 'Bảo'}]) == {'by': 'Bảo'}
    assert new_reminder(seen, 'a2', None) is None
    assert new_reminder(seen, 'a2', [{'by': 'Admin'}]) == {'by': 'Admin'}  # cảnh báo mới tạo sau đó mới được nhắc


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn()
            print('OK ', name)
