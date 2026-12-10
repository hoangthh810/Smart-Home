import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Clock, Download, Mail } from 'lucide-react'
import { collection, getDocs, orderBy, query, where } from 'firebase/firestore'
import { useCurrentHome, useCurrentUser } from '../../store/auth'
import { useDb, useHomeSettings } from '../../store/db'
import { db } from '../../services/firebase'
import { ROOMS } from '../../data/constants'
import { Badge, EmptyState, PageHeader, Tabs } from '../../components/ui'
import SensorChart from '../../components/SensorChart'
import { downloadCsv, fmtDateTime } from '../../utils/format'

const PAGE_SIZE = 30
const SYSTEM_ACTORS = ['Tự động', 'Hệ thống', 'Hẹn giờ', 'Nút trên node']
const RANGES = [
  { value: 1, label: '24 giờ' },
  { value: 7, label: '7 ngày' },
]

function ExportButton({ onClick, disabled }) {
  return (
    <button type="button" className="btn-secondary" onClick={onClick} disabled={disabled}>
      <Download size={16} /> Xuất CSV
    </button>
  )
}

export default function HistoryPage() {
  const [tab, setTab] = useState('alerts')
  return (
    <>
      <PageHeader title="Lịch sử" subtitle="Cảnh báo, nhật ký bật/tắt thiết bị và số liệu cảm biến của ngôi nhà" />
      <div className="mb-4">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'alerts', label: 'Cảnh báo khí gas' },
            { value: 'logs', label: 'Hoạt động' },
            { value: 'sensors', label: 'Cảm biến' },
          ]}
        />
      </div>
      {tab === 'alerts' ? <AlertHistory /> : tab === 'logs' ? <ActivityLog /> : <SensorHistory />}
    </>
  )
}

export function AlertStatus({ alert }) {
  return (
    <div className="flex flex-wrap gap-1">
      {alert.resolvedAt ? <Badge tone="green">Đã an toàn</Badge> : <Badge tone="red">Đang rò gas</Badge>}
      {alert.acknowledgedAt ? <Badge tone="blue">Đã xác nhận</Badge> : <Badge tone="amber">Chưa xác nhận</Badge>}
    </div>
  )
}

function AlertHistory() {
  const home = useCurrentHome()
  const user = useCurrentUser()
  const allAlerts = useDb((s) => s.alerts)
  const acknowledge = useDb((s) => s.acknowledgeAlert)
  const alerts = useMemo(() => allAlerts.filter((a) => a.homeId === home.id), [allAlerts, home.id])

  if (!alerts.length) return <div className="card"><EmptyState>Chưa có cảnh báo nào.</EmptyState></div>

  const exportCsv = () =>
    downloadCsv(
      'canh-bao-gas.csv',
      ['Phát hiện lúc', 'Phòng', 'Chỉ số đỉnh', 'Ngưỡng', 'An toàn lúc', 'Xác nhận bởi', 'Xác nhận lúc', 'Số lần nhắc', 'Email đã gửi'],
      alerts.map((a) => [
        fmtDateTime(a.createdAt), ROOMS[a.room]?.name, a.peakValue, a.threshold, a.resolvedAt ? fmtDateTime(a.resolvedAt) : 'Đang rò gas',
        a.acknowledgedBy ?? '', a.acknowledgedAt ? fmtDateTime(a.acknowledgedAt) : '', a.reminders.length, a.emailsSentTo.join('; '),
      ]),
    )

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <ExportButton onClick={exportCsv} />
      </div>
      {alerts.map((a) => (
        <div key={a.id} className={`card ${!a.acknowledgedAt ? 'ring-2 ring-amber-300' : ''}`}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <p className="font-semibold">
                Rò rỉ khí gas – {ROOMS[a.room]?.name} · chỉ số đỉnh {a.peakValue} (ngưỡng {a.threshold})
              </p>
              <p className="flex items-center gap-1 text-sm text-slate-500">
                <Clock size={14} /> {fmtDateTime(a.createdAt)}
                {a.resolvedAt && ` → an toàn lúc ${fmtDateTime(a.resolvedAt)}`}
              </p>
              {a.emailsSentTo.length > 0 && (
                <p className="flex items-center gap-1 text-sm text-slate-500">
                  <Mail size={14} /> Đã gửi email: {a.emailsSentTo.join(', ')}
                </p>
              )}
              {a.reminders.length > 0 && (
                <p className="text-sm text-amber-700">
                  Quản trị viên đã nhắc nhở {a.reminders.length} lần (gần nhất {fmtDateTime(a.reminders.at(-1).at)})
                </p>
              )}
              {a.acknowledgedAt && (
                <p className="flex items-center gap-1 text-sm text-emerald-700">
                  <CheckCircle2 size={14} /> {a.acknowledgedBy} đã xác nhận lúc {fmtDateTime(a.acknowledgedAt)}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
              <AlertStatus alert={a} />
              {!a.acknowledgedAt && (
                <button className="btn-primary" onClick={() => acknowledge(a.id, user.fullName)}>
                  Tôi đã biết
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

function ActivityLog() {
  const home = useCurrentHome()
  const allLogs = useDb((s) => s.logs)
  const [room, setRoom] = useState('all')
  const [limit, setLimit] = useState(PAGE_SIZE)

  const logs = useMemo(
    () => allLogs.filter((l) => l.homeId === home.id && (room === 'all' || l.room === room)),
    [allLogs, home.id, room],
  )

  return (
    <div className="card">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="text-sm text-slate-600" htmlFor="room-filter">Phòng:</label>
        <select id="room-filter" className="input w-auto" value={room} onChange={(e) => setRoom(e.target.value)}>
          <option value="all">Tất cả</option>
          {Object.values(ROOMS).map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
        <span className="ml-auto text-sm text-slate-400">{logs.length} bản ghi</span>
        <ExportButton
          disabled={!logs.length}
          onClick={() =>
            downloadCsv('nhat-ky-hoat-dong.csv', ['Thời gian', 'Người thực hiện', 'Phòng', 'Hành động'],
              logs.map((l) => [fmtDateTime(l.at), l.actor, ROOMS[l.room]?.name, l.action]))
          }
        />
      </div>

      {!logs.length ? (
        <EmptyState>Chưa có hoạt động nào.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-500">
                <th className="py-2 pr-3 font-medium">Thời gian</th>
                <th className="py-2 pr-3 font-medium">Người thực hiện</th>
                <th className="py-2 pr-3 font-medium">Phòng</th>
                <th className="py-2 font-medium">Hành động</th>
              </tr>
            </thead>
            <tbody>
              {logs.slice(0, limit).map((l) => (
                <tr key={l.id} className="border-b border-slate-100">
                  <td className="py-2 pr-3 whitespace-nowrap text-slate-500">{fmtDateTime(l.at)}</td>
                  <td className="py-2 pr-3">
                    {SYSTEM_ACTORS.some((a) => l.actor.startsWith(a)) ? <Badge tone="violet">{l.actor}</Badge> : l.actor}
                  </td>
                  <td className="py-2 pr-3">{ROOMS[l.room]?.name}</td>
                  <td className="py-2">{l.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {logs.length > limit && (
        <div className="mt-4 text-center">
          <button className="btn-secondary" onClick={() => setLimit(limit + PAGE_SIZE)}>Xem thêm</button>
        </div>
      )}
    </div>
  )
}

// Số liệu Pi ghi mỗi 10 phút: {at, living: {temperature, humidity}, kitchen: {temperature, humidity, gas}}
function SensorHistory() {
  const home = useCurrentHome()
  const settings = useHomeSettings(home.id)
  const [days, setDays] = useState(1)
  const [rows, setRows] = useState(null)

  useEffect(() => {
    let alive = true
    const since = new Date(Date.now() - days * 86400000).toISOString()
    getDocs(query(collection(db, 'homes', home.id, 'history'), where('at', '>=', since), orderBy('at')))
      .then((s) => alive && setRows(s.docs.map((d) => d.data())))
      .catch((e) => {
        console.error('Firestore history:', e)
        if (alive) setRows([])
      })
    return () => {
      alive = false
      setRows(null)
    }
  }, [home.id, days])

  const data = useMemo(
    () =>
      (rows ?? []).map((r) => ({
        time: new Date(r.at).toLocaleString('vi-VN', days > 1 ? { day: '2-digit', month: '2-digit', hour: '2-digit' } : { hour: '2-digit', minute: '2-digit' }),
        livingT: r.living?.temperature,
        kitchenT: r.kitchen?.temperature,
        livingH: r.living?.humidity,
        kitchenH: r.kitchen?.humidity,
        gas: r.kitchen?.gas,
      })),
    [rows, days],
  )

  const exportCsv = () =>
    downloadCsv(
      'so-lieu-cam-bien.csv',
      ['Thời gian', 'Nhiệt độ P.khách (°C)', 'Độ ẩm P.khách (%)', 'Nhiệt độ P.bếp (°C)', 'Độ ẩm P.bếp (%)', 'Gas cao nhất P.bếp'],
      rows.map((r) => [fmtDateTime(r.at), r.living?.temperature, r.living?.humidity, r.kitchen?.temperature, r.kitchen?.humidity, r.kitchen?.gas]),
    )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={days} onChange={setDays} options={RANGES} />
        <span className="text-sm text-slate-400">Trung bình mỗi 10 phút (gas: giá trị cao nhất)</span>
        <span className="ml-auto">
          <ExportButton onClick={exportCsv} disabled={!rows?.length} />
        </span>
      </div>
      {rows === null ? (
        <div className="card"><EmptyState>Đang tải…</EmptyState></div>
      ) : !rows.length ? (
        <div className="card"><EmptyState>Chưa có số liệu. Raspberry Pi lưu số liệu cảm biến mỗi 10 phút khi node đang chạy.</EmptyState></div>
      ) : (
        <>
          <div className="card">
            <h2 className="mb-4 font-semibold">Nhiệt độ (°C)</h2>
            <SensorChart data={data} lines={[
              { key: 'livingT', name: 'Phòng khách', color: '#ef4444', unit: '°C' },
              { key: 'kitchenT', name: 'Phòng bếp', color: '#f59e0b', unit: '°C' },
            ]} />
          </div>
          <div className="card">
            <h2 className="mb-4 font-semibold">Độ ẩm (%)</h2>
            <SensorChart data={data} lines={[
              { key: 'livingH', name: 'Phòng khách', color: '#3b82f6', unit: '%' },
              { key: 'kitchenH', name: 'Phòng bếp', color: '#06b6d4', unit: '%' },
            ]} />
          </div>
          <div className="card">
            <h2 className="mb-4 font-semibold">Khí gas phòng bếp (cao nhất mỗi 10 phút)</h2>
            <SensorChart
              data={data}
              lines={[{ key: 'gas', name: 'Chỉ số gas', color: '#f97316', unit: '' }]}
              refLine={{ value: settings.gasThreshold, label: 'Ngưỡng cảnh báo' }}
            />
          </div>
        </>
      )}
    </div>
  )
}
