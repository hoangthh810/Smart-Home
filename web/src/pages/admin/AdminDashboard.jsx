import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, BellRing, Home, UserPlus, Users } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useDb } from '../../store/db'
import { useAuth } from '../../store/auth'
import { EmptyState, PageHeader, StatCard } from '../../components/ui'
import { RemindButton } from './AdminAlerts'
import { fmtDate, timeAgo } from '../../utils/format'

const monthKeyOf = (iso) => iso.slice(0, 7)

// Thời gian từ lúc phát hiện gas tới khi có người bấm "Tôi đã biết" (phút)
const ackMinutes = (a) => (new Date(a.acknowledgedAt) - new Date(a.createdAt)) / 60000
const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
const fmtMinutes = (m) => (m == null ? '--' : m < 1 ? '< 1 phút' : m < 60 ? `${Math.round(m)} phút` : `${(m / 60).toFixed(1).replace('.', ',')} giờ`)

function lastMonths(n) {
  const out = []
  const d = new Date()
  d.setDate(1)
  for (let i = n - 1; i >= 0; i--) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1)
    out.push({ key: `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`, label: `T${m.getMonth() + 1}` })
  }
  return out
}

export default function AdminDashboard() {
  const homes = useAuth((s) => s.homes)
  const users = useAuth((s) => s.users)
  const alerts = useDb((s) => s.alerts)

  const stats = useMemo(() => {
    const accounts = users.filter((u) => u.role === 'user')
    const thisMonth = monthKeyOf(new Date().toISOString())
    const months = lastMonths(6)
    return {
      accounts,
      active: accounts.filter((u) => u.status === 'active').length,
      newThisMonth: accounts.filter((u) => monthKeyOf(u.createdAt) === thisMonth).length,
      alertsThisMonth: alerts.filter((a) => monthKeyOf(a.createdAt) === thisMonth).length,
      unack: alerts.filter((a) => !a.acknowledgedAt),
      chart: months.map((m) => ({
        label: m.label,
        'Tài khoản mới': accounts.filter((u) => monthKeyOf(u.createdAt) === m.key).length,
        'Cảnh báo gas': alerts.filter((a) => monthKeyOf(a.createdAt) === m.key).length,
      })),
      recent: [...accounts].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
      avgAck: avg(alerts.filter((a) => a.acknowledgedAt).map(ackMinutes)),
      byHome: homes
        .map((h) => {
          const list = alerts.filter((a) => a.homeId === h.id)
          return {
            id: h.id,
            name: h.name,
            members: accounts.filter((u) => u.homeId === h.id).length,
            total: list.length,
            month: list.filter((a) => monthKeyOf(a.createdAt) === thisMonth).length,
            unack: list.filter((a) => !a.acknowledgedAt).length,
            reminders: list.reduce((n, a) => n + (a.reminders?.length ?? 0), 0),
            avgAck: avg(list.filter((a) => a.acknowledgedAt).map(ackMinutes)),
          }
        })
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    }
  }, [homes, users, alerts])

  const homeName = (id) => homes.find((h) => h.id === id)?.name ?? '--'

  return (
    <>
      <PageHeader title="Tổng quan hệ thống" subtitle="Thống kê người dùng và cảnh báo của toàn bộ các nhà" />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={Home} label="Số nhà" value={homes.length} tone="blue" />
        <StatCard icon={Users} label="Tài khoản người dùng" value={stats.accounts.length} hint={`${stats.active} đang hoạt động`} tone="violet" />
        <StatCard icon={UserPlus} label="Tài khoản mới tháng này" value={stats.newThisMonth} tone="green" />
        <StatCard
          icon={BellRing}
          label="Cảnh báo chưa xác nhận"
          value={stats.unack.length}
          hint={`${stats.alertsThisMonth} cảnh báo trong tháng`}
          tone="amber"
          warn={stats.unack.length > 0}
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        {['Tài khoản mới', 'Cảnh báo gas'].map((key, i) => (
          <div key={key} className="card">
            <h2 className="mb-4 font-semibold">{key} theo tháng</h2>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={stats.chart} margin={{ top: 0, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip />
                <Bar dataKey={key} fill={i === 0 ? '#3b82f6' : '#ef4444'} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ))}
      </div>

      <div className="card mt-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Cảnh báo theo nhà</h2>
          <span className="text-sm text-slate-500">Thời gian xác nhận trung bình: <b>{fmtMinutes(stats.avgAck)}</b></span>
        </div>
        {!stats.byHome.length ? (
          <EmptyState>Chưa có nhà nào.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-2 pr-3 font-medium">Nhà</th>
                  <th className="py-2 pr-3 text-right font-medium">Thành viên</th>
                  <th className="py-2 pr-3 text-right font-medium">Tổng cảnh báo</th>
                  <th className="py-2 pr-3 text-right font-medium">Tháng này</th>
                  <th className="py-2 pr-3 text-right font-medium">Chưa xác nhận</th>
                  <th className="py-2 pr-3 text-right font-medium">Lần nhắc nhở</th>
                  <th className="py-2 text-right font-medium">TB xác nhận sau</th>
                </tr>
              </thead>
              <tbody>
                {stats.byHome.map((h) => (
                  <tr key={h.id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-medium">{h.name}</td>
                    <td className="py-2 pr-3 text-right">{h.members}</td>
                    <td className="py-2 pr-3 text-right">{h.total}</td>
                    <td className="py-2 pr-3 text-right">{h.month}</td>
                    <td className={`py-2 pr-3 text-right ${h.unack ? 'font-semibold text-red-600' : ''}`}>{h.unack}</td>
                    <td className="py-2 pr-3 text-right">{h.reminders}</td>
                    <td className="py-2 text-right">{fmtMinutes(h.avgAck)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="card">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Cảnh báo cần nhắc nhở</h2>
            <Link to="/admin/canh-bao" className="flex items-center gap-1 text-sm text-blue-600 hover:underline">
              Tất cả <ArrowRight size={14} />
            </Link>
          </div>
          {!stats.unack.length ? (
            <EmptyState>Không có cảnh báo nào chưa xác nhận.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {stats.unack.map((a) => (
                <li key={a.id} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{homeName(a.homeId)}</p>
                    <p className="text-xs text-slate-500">
                      Chỉ số gas {a.peakValue} · {timeAgo(a.createdAt)}
                      {a.reminders.length > 0 && ` · đã nhắc ${a.reminders.length} lần`}
                    </p>
                  </div>
                  <RemindButton alert={a} small />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Tài khoản mới nhất</h2>
            <Link to="/admin/nguoi-dung" className="flex items-center gap-1 text-sm text-blue-600 hover:underline">
              Quản lý <ArrowRight size={14} />
            </Link>
          </div>
          <ul className="divide-y divide-slate-100">
            {stats.recent.map((u) => (
              <li key={u.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{u.fullName}</p>
                  <p className="truncate text-xs text-slate-500">{u.email} · {homeName(u.homeId)}</p>
                </div>
                <span className="text-xs text-slate-400">{fmtDate(u.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  )
}
