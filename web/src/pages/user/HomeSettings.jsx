import { useState } from 'react'
import { Clock, Mail, Plus, Save, Trash2, X } from 'lucide-react'
import { useAuth, useCurrentHome } from '../../store/auth'
import { useDb, useHomeSettings } from '../../store/db'
import { useLive } from '../../store/live'
import { errorMessage } from '../../services/firebase'
import { CONTROLLABLE_DEVICES, DEVICE_LABELS, ROOMS } from '../../data/constants'
import { EmptyState, Field, HomeIdCopy, PageHeader, Toggle } from '../../components/ui'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_SCHEDULES = 20

// Form lấy giá trị ban đầu từ cài đặt → chờ tải xong từ Firestore mới hiện
export default function HomeSettings() {
  const loaded = useDb((s) => s.settingsLoaded)
  if (!loaded) return <PageHeader title="Cài đặt nhà" subtitle="Đang tải cài đặt…" />
  return <SettingsForm />
}

function SettingsForm() {
  const home = useCurrentHome()
  const settings = useHomeSettings(home.id)
  const updateSettings = useDb((s) => s.updateSettings)
  const members = useAuth((s) => s.users)
  const pushToast = useLive((s) => s.pushToast)

  // Chưa cài email nhận cảnh báo thì gợi ý sẵn email của các thành viên
  const [form, setForm] = useState(() => ({
    ...settings,
    alertEmails: settings.alertEmails.length ? settings.alertEmails : members.map((m) => m.email),
  }))
  const [newEmail, setNewEmail] = useState('')
  const [errors, setErrors] = useState({})

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  const addEmail = () => {
    const email = newEmail.trim().toLowerCase()
    if (!EMAIL_RE.test(email)) return setErrors({ ...errors, email: 'Email không hợp lệ' })
    if (form.alertEmails.includes(email)) return setErrors({ ...errors, email: 'Email đã có trong danh sách' })
    setForm({ ...form, alertEmails: [...form.alertEmails, email] })
    setNewEmail('')
    setErrors({ ...errors, email: null })
  }

  const save = async (e) => {
    e.preventDefault()
    const num = (k) => Number(form[k])
    const errs = {}
    if (!(num('gasThreshold') >= 100 && num('gasThreshold') <= 4095)) errs.gasThreshold = 'Nhập giá trị từ 100 đến 4095'
    if (!(num('offDelayMin') >= 1 && num('offDelayMin') <= 120)) errs.offDelayMin = 'Nhập từ 1 đến 120 phút'
    if (!(num('tempHigh') > 0 && num('tempHigh') < 80)) errs.tempHigh = 'Giá trị không hợp lệ'
    if (!(num('humidityHigh') > 0 && num('humidityHigh') <= 100)) errs.humidityHigh = 'Nhập từ 1 đến 100%'
    if (!form.alertEmails.length) errs.email = 'Cần ít nhất 1 email nhận cảnh báo'
    setErrors(errs)
    if (Object.values(errs).some(Boolean)) return

    try {
      await updateSettings(home.id, {
        gasThreshold: num('gasThreshold'),
        offDelayMin: num('offDelayMin'),
        tempHigh: num('tempHigh'),
        humidityHigh: num('humidityHigh'),
        alertEmails: form.alertEmails,
      })
      pushToast('Đã lưu cài đặt', 'success')
    } catch (err) {
      pushToast(errorMessage(err), 'error')
    }
  }

  return (
    <form onSubmit={save}>
      <PageHeader
        title="Cài đặt nhà"
        subtitle={home.name}
        actions={<button type="submit" className="btn-primary"><Save size={16} /> Lưu thay đổi</button>}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="card space-y-4">
          <div>
            <h2 className="font-semibold">Cảnh báo & tự động</h2>
            <p className="text-sm text-slate-500">Các thông số ảnh hưởng tới cách hệ thống tự xử lý.</p>
          </div>
          <Field label="Ngưỡng cảnh báo khí gas (chỉ số 0–4095)" hint="Không khí sạch ~0–50, có gas ~1000–2400. Vượt ngưỡng: còi kêu, gửi email, hiện cảnh báo trên web" error={errors.gasThreshold}>
            <input type="number" className="input" value={form.gasThreshold} onChange={set('gasThreshold')} />
          </Field>
          <Field label="Tự tắt đèn & quạt khi không có người sau (phút)" hint="Áp dụng cho các phòng đang ở chế độ Tự động" error={errors.offDelayMin}>
            <input type="number" className="input" value={form.offDelayMin} onChange={set('offDelayMin')} />
          </Field>
        </div>

        <div className="card space-y-3">
          <div>
            <h2 className="font-semibold">Lắp đặt thiết bị</h2>
            <p className="text-sm text-slate-500">
              Cài WiFi và ID nhà cho node: giữ nút <b>OK</b> trên node 5 giây → máy tính hoặc điện thoại kết nối WiFi <b>SmartHome-…</b> (mật khẩu hiện trên LCD) → mở trình duyệt vào <b>192.168.4.1</b> (thường tự bật) → dán ID nhà dưới đây, điền WiFi rồi bấm Lưu.
            </p>
          </div>
          <HomeIdCopy id={home.id} />
        </div>

        <div className="card space-y-4">
          <div>
            <h2 className="font-semibold">Ngưỡng hiển thị</h2>
            <p className="text-sm text-slate-500">Chỉ dùng để làm nổi bật chỉ số trên web, không ảnh hưởng tới chế độ Tự động.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Nhiệt độ cao (°C)" error={errors.tempHigh}>
              <input type="number" step="0.5" className="input" value={form.tempHigh} onChange={set('tempHigh')} />
            </Field>
            <Field label="Độ ẩm cao (%)" error={errors.humidityHigh}>
              <input type="number" className="input" value={form.humidityHigh} onChange={set('humidityHigh')} />
            </Field>
          </div>
        </div>

        <div className="card space-y-4">
          <div>
            <h2 className="font-semibold">Email nhận cảnh báo</h2>
            <p className="text-sm text-slate-500">Khi phát hiện khí gas, hệ thống gửi email tới tất cả địa chỉ dưới đây.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {form.alertEmails.map((email) => (
              <span key={email} className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 py-1 pr-1.5 pl-3 text-sm text-blue-700">
                <Mail size={14} /> {email}
                <button
                  type="button"
                  onClick={() => setForm({ ...form, alertEmails: form.alertEmails.filter((x) => x !== email) })}
                  className="cursor-pointer rounded-full p-0.5 hover:bg-blue-100"
                  aria-label={`Xoá ${email}`}
                >
                  <X size={14} />
                </button>
              </span>
            ))}
          </div>
          <Field error={errors.email}>
            <div className="flex gap-2">
              <input
                type="email"
                className="input"
                placeholder="vidu@gmail.com"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addEmail()
                  }
                }}
              />
              <button type="button" className="btn-secondary shrink-0" onClick={addEmail}>
                <Plus size={16} /> Thêm
              </button>
            </div>
          </Field>
        </div>

        <ScheduleCard homeId={home.id} schedules={settings.schedules} />

        <div className="card">
          <h2 className="mb-1 font-semibold">Thành viên trong nhà</h2>
          <p className="mb-4 text-sm text-slate-500">Tài khoản do quản trị viên cấp. Liên hệ quản trị viên để thêm thành viên.</p>
          <ul className="divide-y divide-slate-100">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600">
                  {m.fullName.split(' ').at(-1)[0]}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{m.fullName}</p>
                  <p className="truncate text-xs text-slate-500">{m.email}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </form>
  )
}

// Hẹn giờ bật/tắt hằng ngày – lưu ngay khi thêm/sửa (không cần bấm "Lưu thay đổi"), Pi thực hiện đúng giờ
function ScheduleCard({ homeId, schedules }) {
  const updateSettings = useDb((s) => s.updateSettings)
  const pushToast = useLive((s) => s.pushToast)
  const [draft, setDraft] = useState({ room: 'living', device: 'light', value: true, time: '18:00' })

  const save = (list, msg) =>
    updateSettings(homeId, { schedules: list })
      .then(() => msg && pushToast(msg, 'success'))
      .catch((e) => pushToast(errorMessage(e), 'error'))

  const add = () => {
    if (!/^\d{2}:\d{2}$/.test(draft.time)) return pushToast('Chọn giờ hợp lệ', 'error')
    if (schedules.length >= MAX_SCHEDULES) return pushToast(`Tối đa ${MAX_SCHEDULES} hẹn giờ`, 'error')
    const item = { ...draft, id: Math.random().toString(36).slice(2, 10), enabled: true }
    save([...schedules, item].sort((a, b) => a.time.localeCompare(b.time)), 'Đã thêm hẹn giờ')
  }
  const pick = (key, parse = (v) => v) => (e) => setDraft({ ...draft, [key]: parse(e.target.value) })

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="font-semibold">Hẹn giờ bật/tắt</h2>
        <p className="text-sm text-slate-500">
          Lặp lại hằng ngày. Đến giờ, phòng chuyển sang chế độ Thủ công rồi bật/tắt thiết bị (bỏ qua khi đang báo gas). Raspberry Pi thực hiện, web không cần mở.
        </p>
      </div>
      {!schedules.length ? (
        <EmptyState>Chưa có hẹn giờ nào.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100">
          {schedules.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2">
              <Clock size={16} className="shrink-0 text-slate-400" />
              <p className={`min-w-0 flex-1 text-sm ${s.enabled ? '' : 'text-slate-400 line-through'}`}>
                <b>{s.time}</b> · {s.value ? 'Bật' : 'Tắt'} {DEVICE_LABELS[s.device]} · {ROOMS[s.room]?.name}
              </p>
              <Toggle
                checked={s.enabled}
                onChange={(v) => save(schedules.map((x) => (x.id === s.id ? { ...x, enabled: v } : x)))}
                label={`Bật/tắt hẹn giờ ${s.time}`}
              />
              <button
                type="button"
                onClick={() => save(schedules.filter((x) => x.id !== s.id), 'Đã xoá hẹn giờ')}
                className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                aria-label={`Xoá hẹn giờ ${s.time}`}
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <input type="time" className="input" value={draft.time} onChange={pick('time')} aria-label="Giờ" />
        <select className="input" value={String(draft.value)} onChange={pick('value', (v) => v === 'true')} aria-label="Hành động">
          <option value="true">Bật</option>
          <option value="false">Tắt</option>
        </select>
        <select className="input" value={draft.device} onChange={pick('device')} aria-label="Thiết bị">
          {CONTROLLABLE_DEVICES.map((d) => <option key={d} value={d}>{DEVICE_LABELS[d]}</option>)}
        </select>
        <select className="input" value={draft.room} onChange={pick('room')} aria-label="Phòng">
          {Object.values(ROOMS).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <button type="button" className="btn-secondary col-span-2 sm:col-span-1" onClick={add}>
          <Plus size={16} /> Thêm
        </button>
      </div>
    </div>
  )
}
