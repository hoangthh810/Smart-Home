// Kết nối realtime cho nhà của người dùng đang đăng nhập và xử lý các bản tin nhận được.
import { useEffect } from 'react'
import { USE_SIMULATOR, connect, disconnect } from '../services/realtime'
import { useLive } from '../store/live'
import { settingsOf, useDb } from '../store/db'
import { ROOMS } from '../data/constants'

export function useRealtime(homeId) {
  useEffect(() => {
    if (!homeId) return
    const live = useLive.getState()

    connect(homeId, {
      getSettings: () => settingsOf(useDb.getState(), homeId),
      onMessage: ({ room, kind, payload }) => {
        const db = useDb.getState()
        if (kind === 'sensors') live.onSensors(room, payload)
        else if (kind === 'state') live.onState(room, payload)
        else if (kind === 'event') db.addLog({ homeId, room, ...payload }) // chỉ có ở giả lập (dữ liệu thật: Pi tự ghi nhật ký)
        else if (kind === 'alert') handleAlert(homeId, room, payload)
      },
    })
    live.setConnected(true)

    return () => {
      disconnect()
      useLive.getState().reset()
    }
  }, [homeId])
}

// Dữ liệu thật: Pi tạo cảnh báo trên Firestore, ghi nhật ký và gửi Gmail – web chỉ báo toast;
// chế độ giả lập (không có Pi): web tự tạo cảnh báo + ghi nhật ký, không gửi email.
function handleAlert(homeId, room, payload) {
  const db = useDb.getState()
  const open = db.alerts.find((a) => a.homeId === homeId && a.room === room && !a.resolvedAt)

  if (payload.event === 'start' && !open) {
    const emails = settingsOf(db, homeId).alertEmails
    if (USE_SIMULATOR) {
      db.addAlert({ homeId, room, type: payload.type, peakValue: payload.value, threshold: payload.threshold }).catch(console.error)
      db.addLog({ homeId, room, actor: 'Hệ thống', action: `Phát hiện khí gas (chỉ số ${payload.value}) – bật còi báo` })
    }
    useLive.getState().pushToast(
      emails.length
        ? USE_SIMULATOR ? 'Phát hiện khí gas (giả lập – không gửi email)' : `Đang gửi email cảnh báo tới: ${emails.join(', ')}`
        : 'Chưa cấu hình email nhận cảnh báo!',
      emails.length ? 'info' : 'error',
    )
  } else if (payload.event === 'end' && USE_SIMULATOR) {
    if (open) {
      db.updateAlert(open.id, { resolvedAt: new Date().toISOString(), peakValue: Math.max(open.peakValue, payload.peak) }).catch(console.error)
    }
    db.addLog({ homeId, room, actor: 'Hệ thống', action: `Nồng độ gas ${ROOMS[room].name.toLowerCase()} đã về mức an toàn – tắt còi` })
  }
}
